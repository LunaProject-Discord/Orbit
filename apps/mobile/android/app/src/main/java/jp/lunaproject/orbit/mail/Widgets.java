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
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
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

    /** 同時に取得する数の上限。 */
    private static final int MAX_PARALLEL = 4;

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
                // 控えを共有する種類は、1 回だけ取得する。
                if (fetched.add(kind.key)) fetch(context, kind);
                renderNow(context, EnumSet.of(kind));
            }
        }
    }

    /** サーバーから取得する 1 回分。 */
    private interface Call {
        String run() throws WidgetApi.Failure;
    }

    /** 取得した内容か、取得できなかった理由。 */
    private static final class Result {

        final String body;
        final WidgetStore.Status failure;

        private Result(String body, WidgetStore.Status failure) {
            this.body = body;
            this.failure = failure;
        }

        static Result of(Call call) {
            try {
                return new Result(call.run(), null);
            } catch (WidgetApi.Failure error) {
                return new Result(null, error.status);
            }
        }
    }

    /** 種類ごとに取得するもの (控えの key ごと)。「メール」は、置いてあるウィジェットが選んだフォルダごと。 */
    private static Map<String, Call> calls(Context context, SharedConfig config, WidgetKind kind, long now) {
        Map<String, Call> calls = new LinkedHashMap<>();
        if (kind == WidgetKind.MAIL) {
            for (int id : ids(context, kind)) {
                String source = MailSources.selected(context, id);
                calls.put(MailSources.dataKey(source), () -> WidgetApi.mail(config, source));
            }
        } else if (kind == WidgetKind.MONTH) {
            WidgetDates dates = new WidgetDates(TimeZone.getDefault(), null);
            for (WidgetMonth month : months(context, dates.dayOf(now))) {
                calls.put(MonthWidget.key(month), () -> WidgetApi.month(config, dates, month));
            }
        } else {
            calls.put(kind.key, () -> WidgetApi.agenda(config, new WidgetDates(TimeZone.getDefault(), null), now));
        }
        return calls;
    }

    /** 月のカレンダーのために取得しておく月。 */
    private static List<WidgetMonth> months(Context context, long today) {
        List<WidgetMonth> months = new ArrayList<>();
        for (int id : ids(context, WidgetKind.MONTH)) months.add(MonthWidget.shown(context, id, today));
        // 月の最後の日には次の月も取得し、0 時に月が変わってもすぐ出せるようにする。
        months.add(WidgetMonth.of(today + 1));
        return months;
    }

    private static void fetch(Context context, WidgetKind kind) {
        SharedConfig config = SharedConfig.load(context);
        if (!config.usable()) return;
        long now = System.currentTimeMillis();
        Map<String, Call> calls = calls(context, config, kind, now);
        fetch(context, config, calls, now);
        if (kind == WidgetKind.MAIL) forgetUnusedMail(context);
        // 矢印で見ただけの月の控えは残さない。
        if (kind == WidgetKind.MONTH) WidgetStore.retain(context, MonthWidget.DATA_PREFIX, calls.keySet());
    }

    private static void fetch(Context context, SharedConfig config, Map<String, Call> calls, long now) {
        Map<String, Result> results = run(calls);
        // 取得している間にログアウトや利用者の切り替えがあれば、前の利用者の内容を残さない。
        SharedConfig current = SharedConfig.load(context);
        if (!current.sessionToken.equals(config.sessionToken) || !current.serverUrl.equals(config.serverUrl)) return;
        for (Map.Entry<String, Result> entry : results.entrySet()) {
            Result result = entry.getValue();
            if (result.failure == null) WidgetStore.saveData(context, entry.getKey(), result.body, now);
            else WidgetStore.saveFailure(context, entry.getKey(), result.failure);
        }
    }

    /** 同時に取得する (フォルダの数だけ待つ時間が延びて、途中で打ち切られないようにする)。 */
    private static Map<String, Result> run(Map<String, Call> calls) {
        Map<String, Result> results = new LinkedHashMap<>();
        if (calls.size() == 1) {
            for (Map.Entry<String, Call> entry : calls.entrySet()) results.put(entry.getKey(), Result.of(entry.getValue()));
            return results;
        }
        if (calls.isEmpty()) return results;
        ExecutorService pool = Executors.newFixedThreadPool(Math.min(calls.size(), MAX_PARALLEL));
        try {
            Map<String, Future<Result>> waiting = new LinkedHashMap<>();
            for (Map.Entry<String, Call> entry : calls.entrySet()) {
                waiting.put(entry.getKey(), pool.submit(() -> Result.of(entry.getValue())));
            }
            for (Map.Entry<String, Future<Result>> entry : waiting.entrySet()) {
                results.put(entry.getKey(), entry.getValue().get());
            }
        } catch (InterruptedException error) {
            Thread.currentThread().interrupt();
        } catch (ExecutionException error) {
            throw new IllegalStateException(error);
        } finally {
            pool.shutdownNow();
        }
        return results;
    }

    /** どのウィジェットも選んでいないフォルダの控え (件名など) を消す。 */
    private static void forgetUnusedMail(Context context) {
        Set<String> used = new HashSet<>();
        for (int id : ids(context, WidgetKind.MAIL)) used.add(MailSources.dataKey(MailSources.selected(context, id)));
        WidgetStore.retain(context, MailSources.DATA_PREFIX, used);
    }

    /** 「メール」のウィジェットに出すフォルダを選んだ (MailWidgetConfigActivity)。控えがあればすぐ出し、取得し直す。 */
    static void selectMailSource(Context context, int id, String source) {
        Context app = context.getApplicationContext();
        MailSources.select(app, id, source);
        EXECUTOR.execute(() -> {
            renderNow(app, EnumSet.of(WidgetKind.MAIL));
            refreshNow(app, EnumSet.of(WidgetKind.MAIL));
        });
    }

    /** 「メール」のウィジェットがホーム画面から外された。 */
    static void mailRemoved(Context context, int[] removed) {
        Context app = context.getApplicationContext();
        MailSources.forget(app, removed);
        EXECUTOR.execute(() -> {
            synchronized (LOCK) {
                forgetUnusedMail(app);
            }
        });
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
                    SharedConfig config = SharedConfig.load(app);
                    if (!config.usable()) return;
                    Call call = () -> WidgetApi.month(config, dates, month);
                    fetch(app, config, Collections.singletonMap(MonthWidget.key(month), call), System.currentTimeMillis());
                    renderNow(app, kinds);
                }
            } finally {
                pending.finish();
            }
        });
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
                return MailWidget.build(context, id, options, now);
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
