package jp.lunaproject.orbit.mail;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.style.StyleSpan;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.json.JSONObject;

/**
 * メールと予定のウィジェットで共通の描き方。
 *
 * ウィジェットはホームのアプリの中に描かれるので、RemoteViews で扱える部品だけを使う。
 * 色はできるだけレイアウトの色のリソースのままにして、OS のライト / ダークの切り替えにすぐ従わせる。
 */
final class WidgetViews {

    /** 大きさごとの描き方。 */
    interface Layout {
        /** heightDp は、並べる行の数を決めるための高さ (スクロールできる一覧を使える OS では使わない)。 */
        RemoteViews build(int heightDp);
    }

    /** 置いてある大きさ (dp) に合わせた描き方。 */
    interface ExactLayout {
        RemoteViews build(int widthDp, int heightDp);
    }

    /** 並べる 1 行。click は押したときの違い (無ければ押せない)。 */
    static final class Item {

        final RemoteViews views;
        final Intent click;
        /** Android 11 以前で、入る行の数を決めるための高さ。 */
        final int heightDp;

        Item(RemoteViews views, Intent click, int heightDp) {
            this.views = views;
            this.click = click;
            this.heightDp = heightDp;
        }
    }

    // PendingIntent の番号。同じ形の Intent (中身の違いは extras だけ) を区別する。
    static final int REQUEST_OPEN_INBOX = 0x57490001;
    static final int REQUEST_COMPOSE = 0x57490002;
    static final int REQUEST_MAIL_ROW = 0x57490003;
    static final int REQUEST_CALENDAR = 0x57490004;
    static final int REQUEST_EVENT_ROW = 0x57490005;
    static final int REQUEST_NEXT_LINK = 0x57490006;
    static final int REQUEST_NEXT_MAP = 0x57490007;
    static final int REQUEST_CHOOSE_FOLDER = 0x5749000B;

    /** 置いてある大きさごとに作る数の上限 (ウィジェットの更新で送れる量に限りがある)。 */
    private static final int MAX_EXACT_SIZES = 4;

    private static final int DEFAULT_WIDTH_DP = 250;
    private static final int DEFAULT_HEIGHT_DP = 110;

    private WidgetViews() {}

    /**
     * 大きさに合うレイアウトを選ぶ。sizes は小さい順。Android 12 以降は全部を渡し、ホームのアプリが
     * 大きさに合わせて選ぶ (大きさを変えている間もすぐ切り替わる)。それより前は、今の大きさで 1 つ選ぶ。
     */
    static RemoteViews responsive(Context context, Bundle options, Map<SizeF, Layout> sizes) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
            for (Map.Entry<SizeF, Layout> entry : sizes.entrySet()) {
                views.put(entry.getKey(), entry.getValue().build((int) entry.getKey().getHeight()));
            }
            return new RemoteViews(views);
        }
        SizeF size = currentSize(context, options);
        Layout chosen = null;
        for (Map.Entry<SizeF, Layout> entry : sizes.entrySet()) {
            boolean fits = entry.getKey().getWidth() <= size.getWidth() && entry.getKey().getHeight() <= size.getHeight();
            if (chosen == null || fits) chosen = entry.getValue();
        }
        return chosen.build((int) size.getHeight());
    }

    /**
     * 置いてある大きさちょうどに作る。Android 12 以降はホームのアプリが伝えた大きさ (縦向きと横向きなど) の
     * 分だけ作って渡し、それより前は今の大きさで作る。大きさが変われば onAppWidgetOptionsChanged で作り直す。
     */
    static RemoteViews exact(Context context, Bundle options, ExactLayout layout) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            List<SizeF> sizes = options == null
                ? null
                : options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (sizes != null && !sizes.isEmpty()) {
                Map<SizeF, RemoteViews> views = new LinkedHashMap<>();
                for (SizeF size : sizes.subList(0, Math.min(MAX_EXACT_SIZES, sizes.size()))) {
                    views.put(size, layout.build((int) size.getWidth(), (int) size.getHeight()));
                }
                return new RemoteViews(views);
            }
        }
        SizeF size = currentSize(context, options);
        return layout.build((int) size.getWidth(), (int) size.getHeight());
    }

    /** 今の向きでの大きさ (dp)。 */
    private static SizeF currentSize(Context context, Bundle options) {
        // 縦向きでは幅が最小・高さが最大、横向きではその逆になる。
        boolean landscape =
            context.getResources().getConfiguration().orientation == Configuration.ORIENTATION_LANDSCAPE;
        int width = size(
            options,
            landscape ? AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH : AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH,
            DEFAULT_WIDTH_DP
        );
        int height = size(
            options,
            landscape ? AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT : AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT,
            DEFAULT_HEIGHT_DP
        );
        return new SizeF(width, height);
    }

    private static int size(Bundle options, String key, int fallback) {
        int value = options == null ? 0 : options.getInt(key, 0);
        return value > 0 ? value : fallback;
    }

    // -----------------------------------------------------------------------
    // 状態の文
    // -----------------------------------------------------------------------

    static String message(Context context, WidgetKind kind, JSONObject data) {
        return message(context, kind.key, data);
    }

    /** 内容の代わりに出す文 (ログインしていない、まだ取得していないなど)。内容を出せるなら null。 */
    static String message(Context context, String key, JSONObject data) {
        WidgetStore.Status status = WidgetStore.status(context, key);
        if (!SharedConfig.load(context).usable() || status == WidgetStore.Status.UNAUTHORIZED) {
            return context.getString(R.string.widget_signed_out);
        }
        if (data != null) return null;
        switch (status) {
            case UNSUPPORTED:
                return context.getString(R.string.widget_unsupported);
            case MISSING:
                return context.getString(R.string.widget_source_missing);
            case FAILED:
                return context.getString(R.string.widget_failed);
            default:
                return context.getString(R.string.widget_loading);
        }
    }

    /** 待つかやり直せば内容を出せるか (ログインやサーバーの更新が要るなら false)。 */
    static boolean mayLoad(Context context, String key) {
        WidgetStore.Status status = WidgetStore.status(context, key);
        return (
            SharedConfig.load(context).usable() &&
            status != WidgetStore.Status.UNAUTHORIZED &&
            status != WidgetStore.Status.UNSUPPORTED
        );
    }

    static void setStatus(Context context, RemoteViews views, WidgetKind kind, WidgetDates dates, boolean hasData, long now) {
        setStatus(context, views, kind.key, dates, hasData, now);
    }

    /** 直前の取得に失敗していれば、いつの内容かを下に出す。出したら true。 */
    static boolean setStatus(Context context, RemoteViews views, String key, WidgetDates dates, boolean hasData, long now) {
        WidgetStore.Status status = WidgetStore.status(context, key);
        boolean stale = hasData && (status == WidgetStore.Status.FAILED || status == WidgetStore.Status.UNSUPPORTED);
        views.setViewVisibility(R.id.widget_status, stale ? View.VISIBLE : View.GONE);
        if (stale) {
            String at = dates.list(WidgetStore.updatedAt(context, key), now);
            views.setTextViewText(R.id.widget_status, context.getString(R.string.widget_stale, at));
        }
        return stale;
    }

    // -----------------------------------------------------------------------
    // 一覧
    // -----------------------------------------------------------------------

    /** 一覧の代わりに文を出す。 */
    static void setMessage(RemoteViews views, String message) {
        views.setTextViewText(R.id.widget_message, message);
        views.setViewVisibility(R.id.widget_message, View.VISIBLE);
        views.setViewVisibility(R.id.widget_list, View.GONE);
        views.setViewVisibility(R.id.widget_rows, View.GONE);
    }

    /**
     * 行を並べる。Android 12 以降はスクロールできる一覧、それより前は入る分だけを並べる
     * (古い OS のスクロールする一覧には専用のサービスが要るので使わない)。
     * base は行を押したときの Intent の共通の部分で、行ごとの違いは Item.click。
     */
    static void setItems(
        Context context,
        RemoteViews views,
        List<Item> items,
        int viewTypes,
        Intent base,
        int requestCode,
        int availableDp
    ) {
        views.setViewVisibility(R.id.widget_message, View.GONE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            RemoteViews.RemoteCollectionItems.Builder list = new RemoteViews.RemoteCollectionItems.Builder()
                .setViewTypeCount(viewTypes);
            for (int index = 0; index < items.size(); index++) {
                Item item = items.get(index);
                if (item.click != null) item.views.setOnClickFillInIntent(R.id.widget_row, item.click);
                list.addItem(index, item.views);
            }
            views.setViewVisibility(R.id.widget_list, View.VISIBLE);
            views.setViewVisibility(R.id.widget_rows, View.GONE);
            views.setRemoteAdapter(R.id.widget_list, list.build());
            // 行ごとの違い (fillInIntent) を足せるよう MUTABLE にする。宛先は MainActivity に決めてある。
            views.setPendingIntentTemplate(
                R.id.widget_list,
                PendingIntent.getActivity(
                    context,
                    requestCode,
                    base,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE
                )
            );
            return;
        }
        views.setViewVisibility(R.id.widget_list, View.GONE);
        views.setViewVisibility(R.id.widget_rows, View.VISIBLE);
        views.removeAllViews(R.id.widget_rows);
        int used = 0;
        for (int index = 0; index < items.size(); index++) {
            Item item = items.get(index);
            used += item.heightDp;
            // 日付の見出しは、次の予定も入るときだけ出す (見出しだけが最後に残らないようにする)。
            int needed = item.click == null && index + 1 < items.size() ? used + items.get(index + 1).heightDp : used;
            if (index > 0 && needed > availableDp) break;
            if (item.click != null) {
                Intent intent = new Intent(base);
                intent.fillIn(item.click, 0);
                item.views.setOnClickPendingIntent(R.id.widget_row, activity(context, requestCode + (index + 1) * 0x100, intent));
            }
            views.addView(R.id.widget_rows, item.views);
        }
    }

    // -----------------------------------------------------------------------
    // 押したときに開く先
    // -----------------------------------------------------------------------

    /** ウィジェットごとに中身の違う PendingIntent の番号 (同じ番号だと、あとから描いた方の中身で上書きされる)。 */
    static int requestFor(int requestCode, int widgetId) {
        return requestCode + (widgetId << 16);
    }

    static PendingIntent activity(Context context, int requestCode, Intent intent) {
        return PendingIntent.getActivity(
            context,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    static Intent open(Context context) {
        Intent intent = new Intent(context, MainActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return intent;
    }

    static Intent openUrl(Context context, String action, Uri url) {
        return open(context).setAction(action).setData(url);
    }

    /**
     * メールを開くときの extras。新着メールの通知を押したときと同じ形で、画面が messageId のメールを開く
     * (MailNotifications.base)。messageId が空なら一覧だけを開く。path は開くフォルダの画面の URL
     * (サーバーの応答の source.path) で、null なら全アカウントの受信トレイ。
     */
    static Intent mailExtras(Intent intent, String messageId, String path) {
        intent.putExtra("google.message_id", "widget:" + messageId).putExtra("messageId", messageId);
        return path == null ? intent : intent.putExtra("path", path);
    }

    // -----------------------------------------------------------------------
    // 文字
    // -----------------------------------------------------------------------

    static CharSequence bold(String text, boolean bold) {
        if (!bold) return text;
        SpannableString result = new SpannableString(text);
        result.setSpan(new StyleSpan(Typeface.BOLD), 0, text.length(), Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        return result;
    }

    /** 文字の色。Android 12 以降は、あとから OS のライト / ダークが切り替わっても従う。 */
    static void setTextColor(Context context, RemoteViews views, int id, int color) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) views.setColor(id, "setTextColor", color);
        else views.setTextColor(id, context.getColor(color));
    }
}
