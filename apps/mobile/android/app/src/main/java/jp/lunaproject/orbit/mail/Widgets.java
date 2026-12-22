package jp.lunaproject.orbit.mail;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/**
 * ホーム画面のウィジェットの更新。内容はサーバーから取得して控え (WidgetStore) に置き、控えから描く。
 *
 * 更新するとき:
 *   - 30 分ごと (res/xml の updatePeriodMillis)、置いたとき、再起動のあと (AppWidgetProvider.onUpdate)
 *   - 新着メールや予定の知らせ (FCM) が届いたとき (OrbitMessagingService)
 *   - アプリを裏へ回したとき (MainActivity.onStop) と、ログイン・ログアウト・カレンダーの表示の
 *     切り替え (AppShellPlugin)
 *   - 月のカレンダーの矢印を押したとき (showMonth。その月だけ)
 *   - 今日の予定が終わるときと、日が変わるとき (scheduleNextChange のアラーム)。「次の予定」を
 *     置いていれば、予定が始まるときなど (WidgetNextEvent.nextChange) も
 */
final class Widgets {

    /** 表示が変わる時刻に自分へ送る合図。 */
    static final String ACTION_TICK = "jp.lunaproject.orbit.mail.WIDGET_TICK";
    /** 月のカレンダーの矢印 (WidgetActionReceiver)。 */
    static final String ACTION_SHOW_MONTH = "jp.lunaproject.orbit.mail.WIDGET_SHOW_MONTH";
    /** 時刻ちょうどの前に届いて、同じ表示のまま終わらないようにする余裕。 */
    private static final long TICK_MARGIN_MS = 1_000;

    private static final ExecutorService EXECUTOR = Executors.newSingleThreadExecutor(
        (task) -> new Thread(task, "orbit-widgets")
    );
    /** 取得と描画を 1 つずつ行う (古い内容で新しい内容を上書きしない)。 */
    private static final Object LOCK = new Object();

    private Widgets() {}

    /** ホーム画面に置いてある種類。 */
    private static EnumSet<WidgetKind> placed(Context context) {
        EnumSet<WidgetKind> kinds = EnumSet.noneOf(WidgetKind.class);
        for (WidgetKind kind : WidgetKind.values()) {
            if (ids(context, kind).length > 0) kinds.add(kind);
        }
        return kinds;
    }

    private static int[] ids(Context context, WidgetKind kind) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        // ウィジェットに対応していない端末では null になる。
        if (manager == null) return new int[0];
        return manager.getAppWidgetIds(new ComponentName(context, kind.provider));
    }

    /** 取得し直して描く (別のスレッドで行う)。置いていなければ何もしない。 */
    static void refresh(Context context) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> refreshNow(app));
    }

    /** 控えから描き直す (別のスレッドで行う)。 */
    static void render(Context context) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> renderNow(app, placed(app)));
    }

    /** BroadcastReceiver から更新する。取得が終わるまで、プロセスを止められないようにする。 */
    static void refresh(Context context, WidgetKind kind, BroadcastReceiver.PendingResult pending) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                // 取得を待つ間も、控えの内容か「読み込み中」を出しておく。
                renderNow(app, EnumSet.of(kind));
                refreshNow(app, EnumSet.of(kind));
            } finally {
                pending.finish();
            }
        });
    }

    /** 取得し直して描く (今のスレッドで行う。画面のスレッドからは呼ばない)。 */
    static void refreshNow(Context context) {
        refreshNow(context, placed(context));
    }

    private static void refreshNow(Context context, EnumSet<WidgetKind> kinds) {
        synchronized (LOCK) {
            Set<String> fetched = new HashSet<>();
            for (WidgetKind kind : kinds) {
                for (Map.Entry<String, String> source : sources(context, kind).entrySet()) {
                    // 控えを共有する種類は、1 回だけ取得する。
                    if (fetched.add(source.getKey())) fetch(context, source.getKey(), source.getValue());
                }
                renderNow(context, EnumSet.of(kind));
            }
        }
    }

    /** 取得する内容 (控えの名前 → サーバーの口)。 */
    private static Map<String, String> sources(Context context, WidgetKind kind) {
        WidgetDates dates = new WidgetDates(TimeZone.getDefault(), null);
        long now = System.currentTimeMillis();
        Map<String, String> sources = new LinkedHashMap<>();
        switch (kind) {
            case MAIL:
                sources.put(kind.key, WidgetApi.mailPath());
                break;
            case AGENDA:
            case NEXT_EVENT:
                sources.put(kind.key, WidgetApi.agendaPath(dates, now));
                break;
            case MONTH:
                long today = dates.dayOf(now);
                List<WidgetMonth> months = new ArrayList<>();
                for (int id : ids(context, kind)) months.add(MonthWidget.shown(context, id, today));
                // 月の最後の日には次の月も取得し、0 時に月が変わってもすぐ出せるようにする。
                months.add(WidgetMonth.of(today + 1));
                for (WidgetMonth month : months) {
                    sources.put(MonthWidget.key(month), WidgetApi.monthPath(dates, month));
                }
                // 矢印で見ただけの月の控えは残さない。
                WidgetStore.prune(context, kind.key + ":", sources.keySet());
                break;
        }
        return sources;
    }

    /** 月のカレンダーに出す月を変える。控えがあればすぐ出し、新しい内容を取得して描き直す。 */
    static void showMonth(Context context, int id, WidgetMonth month, BroadcastReceiver.PendingResult pending) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            try {
                WidgetDates dates = new WidgetDates(TimeZone.getDefault(), null);
                EnumSet<WidgetKind> kinds = EnumSet.of(WidgetKind.MONTH);
                synchronized (LOCK) {
                    WidgetStore.saveMonth(app, id, month.id(), dates.dayOf(System.currentTimeMillis()));
                    renderNow(app, kinds);
                    fetch(app, MonthWidget.key(month), WidgetApi.monthPath(dates, month));
                    renderNow(app, kinds);
                }
            } finally {
                pending.finish();
            }
        });
    }

    private static void fetch(Context context, String key, String path) {
        SharedConfig config = SharedConfig.load(context);
        if (!config.usable()) return;
        long now = System.currentTimeMillis();
        String body = null;
        WidgetStore.Status failure = null;
        try {
            body = WidgetApi.fetch(config, path);
        } catch (WidgetApi.Failure error) {
            failure = error.status;
        }
        // 取得している間にログアウトや利用者の切り替えがあれば、前の利用者の内容を残さない。
        SharedConfig current = SharedConfig.load(context);
        if (!current.sessionToken.equals(config.sessionToken) || !current.serverUrl.equals(config.serverUrl)) return;
        if (failure == null) WidgetStore.saveData(context, key, body, now);
        else WidgetStore.saveFailure(context, key, failure);
    }

    private static void renderNow(Context context, EnumSet<WidgetKind> kinds) {
        synchronized (LOCK) {
            AppWidgetManager manager = AppWidgetManager.getInstance(context);
            if (manager == null) return;
            for (WidgetKind kind : kinds) {
                for (int id : ids(context, kind)) {
                    manager.updateAppWidget(id, build(context, kind, id, manager.getAppWidgetOptions(id)));
                }
            }
            scheduleNextChange(context);
        }
    }

    private static RemoteViews build(Context context, WidgetKind kind, int id, Bundle options) {
        long now = System.currentTimeMillis();
        switch (kind) {
            case MAIL:
                return MailWidget.build(context, options, now);
            case NEXT_EVENT:
                return NextEventWidget.build(context, options, now);
            case AGENDA:
                return AgendaWidget.build(context, options, now);
            default:
                return MonthWidget.build(context, options, id, now);
        }
    }

    /**
     * 次に表示が変わる時刻 (今日の予定の終わり、0 時) に描き直す。正確でなくてよいので、
     * 端末を起こさないアラームを使う (画面が消えていれば、次に点いたときに届く)。
     */
    private static void scheduleNextChange(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        Intent intent = new Intent(context, WidgetTickReceiver.class).setAction(ACTION_TICK);
        PendingIntent pending = PendingIntent.getBroadcast(
            context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
        if (placed(context).isEmpty()) {
            alarms.cancel(pending);
            return;
        }
        long now = System.currentTimeMillis();
        JSONObject agenda = WidgetStore.data(context, WidgetKind.AGENDA);
        WidgetDates dates = new WidgetDates(TimeZone.getDefault(), null);
        List<WidgetAgenda.Event> events = WidgetAgenda.parse(
            agenda == null ? new JSONObject() : agenda,
            WidgetStore.calendars(context),
            dates
        );
        long next = WidgetAgenda.nextChange(events, now, dates) + TICK_MARGIN_MS;
        if (placed(context).contains(WidgetKind.NEXT_EVENT)) {
            next = Math.min(next, WidgetNextEvent.nextChange(events, now, dates) + TICK_MARGIN_MS);
            next = WidgetNextEvent.alarmAt(now, next);
        }
        alarms.set(AlarmManager.RTC, next, pending);
    }

    /** ログイン・ログアウト・利用者の切り替えがあった。前の利用者の内容を消して取得し直す。 */
    static void sessionChanged(Context context) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            // 前のログインでの取得が終わるのを待って消す (そのあとに前の内容が書かれない)。
            synchronized (LOCK) {
                WidgetStore.clear(app);
            }
            renderNow(app, placed(app));
            refreshNow(app);
        });
    }

    /** 画面が伝えたカレンダーの表示と色 (WidgetStore.calendars) を覚え、変わっていれば描き直す。 */
    static void setCalendars(Context context, JSONObject calendars) {
        Context app = context.getApplicationContext();
        EXECUTOR.execute(() -> {
            if (WidgetStore.saveCalendars(app, calendars)) renderNow(app, placed(app));
        });
    }
}
