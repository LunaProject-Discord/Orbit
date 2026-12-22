package jp.lunaproject.orbit.mail;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.TextUtils;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 「メール」のウィジェット。選んだフォルダ (選んでいなければ全アカウントの受信トレイ) の未読の数と、
 * 新しい順のメール。フォルダは、置くときと、長押しの「設定」で選ぶ (MailWidgetConfigActivity)。
 * 小は未読の数と最新の 1 通 (高さが足りなければ未読の数だけ)、中は 1 行ずつの一覧、大は本文の冒頭まで出す一覧。
 */
public class MailWidget extends AppWidgetProvider {

    private static final SizeF TINY = new SizeF(110, 110);
    private static final SizeF SMALL = new SizeF(110, 136);
    private static final SizeF MEDIUM = new SizeF(210, 110);
    private static final SizeF LARGE = new SizeF(210, 220);

    /** 見出しと余白の高さ。残りに行を並べる。 */
    private static final int CHROME_DP = 64;
    private static final int COMPACT_ROW_DP = 32;
    private static final int RICH_ROW_DP = 66;

    /** 差出人の頭文字の丸の色 (白い文字が読める濃さ)。 */
    private static final int[] AVATAR_COLORS = {
        0xFF5B5BF0, 0xFF2B3137, 0xFF0D9276, 0xFFD9480F, 0xFF2F7DD8, 0xFF8B5CF6, 0xFFDB2777, 0xFFA16207,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Widgets.refresh(context, WidgetKind.MAIL, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        Widgets.render(context);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        Widgets.mailRemoved(context, ids);
    }

    /** 描くのに使う内容。大きさごとに同じものを使う。 */
    private static final class Content {

        final Context context;
        final int widgetId;
        final String selected;
        /** 控えの名前 (WidgetStore)。 */
        final String key;
        /** メールの代わりに出す文 (メールを出せるなら null)。 */
        final String message;
        /** サーバーの応答 (メールを出せないなら null)。 */
        final JSONObject data;
        /** 応答のうち、選んだフォルダの見出しと開く先。選んでいなければ null。 */
        private final JSONObject source;

        Content(Context context, int widgetId) {
            this.context = context;
            this.widgetId = widgetId;
            this.selected = MailSources.selected(context, widgetId);
            this.key = MailSources.dataKey(selected);
            JSONObject stored = WidgetStore.data(context, key);
            this.message = WidgetViews.message(context, key, stored);
            this.data = message == null ? stored : null;
            this.source = data == null ? null : data.optJSONObject("source");
        }

        private String sourceText(String name) {
            return source == null ? null : CalendarNotifications.optString(source, name);
        }

        /** 見出し。狭いとき (wide でない) は 1 つだけにし、受信トレイならアカウントの名前を出す。 */
        CharSequence title(boolean wide) {
            String title = sourceText("title");
            if (title == null) {
                return WidgetViews.bold(context.getString(selected == null ? R.string.widget_inbox : R.string.widget_mail_name), true);
            }
            String account = sourceText("account");
            if (account == null) return WidgetViews.bold(title, true);
            if (!wide) return WidgetViews.bold("inbox".equals(sourceText("role")) ? account : title, true);
            return TextUtils.concat(WidgetViews.bold(title, true), "  " + account);
        }

        String path() {
            return sourceText("path");
        }

        PendingIntent activity(int requestCode, Intent intent) {
            return WidgetViews.activity(context, WidgetViews.requestFor(requestCode, widgetId), intent);
        }

        /** 余白や見出しを押したとき。フォルダを開く。無くなっていれば、選び直す画面を出す。 */
        PendingIntent open() {
            if (data == null && WidgetStore.status(context, key) == WidgetStore.Status.MISSING && SharedConfig.load(context).usable()) {
                return activity(WidgetViews.REQUEST_CHOOSE_FOLDER, MailWidgetConfigActivity.intent(context, widgetId));
            }
            return activity(WidgetViews.REQUEST_OPEN_INBOX, WidgetViews.mailExtras(WidgetViews.open(context), "", path()));
        }
    }

    static RemoteViews build(Context context, int widgetId, Bundle options, long now) {
        Content content = new Content(context, widgetId);
        JSONObject shown = content.data;
        WidgetDates dates = new WidgetDates(TimeZone.getDefault(), shown == null ? null : shown.optJSONObject("dateFormat"));
        Map<SizeF, WidgetViews.Layout> sizes = new LinkedHashMap<>();
        sizes.put(TINY, (height) -> small(content, false));
        sizes.put(SMALL, (height) -> small(content, true));
        sizes.put(MEDIUM, (height) -> list(content, dates, now, false, height));
        sizes.put(LARGE, (height) -> list(content, dates, now, true, height));
        return WidgetViews.responsive(context, options, sizes);
    }

    private static RemoteViews small(Content content, boolean showLatest) {
        Context context = content.context;
        JSONObject data = content.data;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_mail_small);
        views.setOnClickPendingIntent(android.R.id.background, content.open());
        views.setTextViewText(R.id.widget_title, content.title(false));
        views.setViewVisibility(R.id.widget_content, data == null ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_message, data == null ? View.VISIBLE : View.GONE);
        if (data == null) {
            views.setTextViewText(R.id.widget_message, content.message);
            return views;
        }
        views.setTextViewText(R.id.widget_count, count(data.optInt("unreadCount"), 9999));
        views.setTextViewText(R.id.widget_unit, context.getString(showLatest ? R.string.widget_unread_unit : R.string.widget_unread));
        JSONArray messages = data.optJSONArray("messages");
        JSONObject latest = messages == null ? null : messages.optJSONObject(0);
        views.setViewVisibility(R.id.widget_sender, showLatest && latest != null ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_subject, showLatest ? View.VISIBLE : View.GONE);
        if (latest == null) {
            views.setTextViewText(R.id.widget_subject, context.getString(R.string.widget_no_messages));
        } else {
            views.setTextViewText(R.id.widget_sender, latest.optString("from"));
            views.setTextViewText(R.id.widget_subject, subject(context, latest));
        }
        return views;
    }

    private static RemoteViews list(
        Content content,
        WidgetDates dates,
        long now,
        boolean rich,
        int height
    ) {
        Context context = content.context;
        JSONObject data = content.data;
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_mail);
        views.setOnClickPendingIntent(android.R.id.background, content.open());
        views.setTextViewText(R.id.widget_title, content.title(true));
        views.setOnClickPendingIntent(
            R.id.widget_action,
            WidgetViews.activity(
                context,
                WidgetViews.REQUEST_COMPOSE,
                WidgetViews.openUrl(context, Intent.ACTION_SENDTO, Uri.parse("mailto:"))
            )
        );
        int unread = data == null ? 0 : data.optInt("unreadCount");
        views.setViewVisibility(R.id.widget_action, data == null ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_count, unread > 0 ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.widget_count, count(unread, 999));
        views.setContentDescription(R.id.widget_count, context.getString(R.string.widget_unread) + " " + unread);
        WidgetViews.setStatus(context, views, content.key, dates, data != null, now);

        JSONArray messages = data == null ? null : data.optJSONArray("messages");
        if (data == null || messages == null || messages.length() == 0) {
            WidgetViews.setMessage(views, data == null ? content.message : context.getString(R.string.widget_no_messages));
            return views;
        }
        List<WidgetViews.Item> items = new ArrayList<>();
        for (int index = 0; index < messages.length(); index++) {
            JSONObject json = messages.optJSONObject(index);
            if (json != null) items.add(row(content, json, dates, now, rich, index == 0));
        }
        WidgetViews.setItems(
            context,
            views,
            items,
            1,
            WidgetViews.open(context),
            WidgetViews.requestFor(WidgetViews.REQUEST_MAIL_ROW, content.widgetId),
            height - CHROME_DP
        );
        return views;
    }

    private static WidgetViews.Item row(
        Content content,
        JSONObject json,
        WidgetDates dates,
        long now,
        boolean rich,
        boolean first
    ) {
        Context context = content.context;
        RemoteViews views = new RemoteViews(
            context.getPackageName(),
            rich ? R.layout.widget_mail_row_rich : R.layout.widget_mail_row_compact
        );
        boolean unread = !json.optBoolean("seen");
        String from = json.optString("from");
        views.setTextViewText(R.id.widget_sender, WidgetViews.bold(from, unread));
        views.setTextViewText(R.id.widget_subject, WidgetViews.bold(subject(context, json), unread));
        String time = "";
        try {
            long received = WidgetAgenda.parseTime(json.optString("receivedAt"));
            time = rich ? dates.list(received, now) : dates.shortList(received, now);
        } catch (java.text.ParseException error) {
            // 日時が読めなければ、出さない。
        }
        views.setTextViewText(R.id.widget_time, time);
        if (rich) {
            views.setViewVisibility(R.id.widget_row_divider, first ? View.GONE : View.VISIBLE);
            views.setTextViewText(R.id.widget_snippet, json.optString("snippet"));
            views.setTextViewText(R.id.widget_initial, initial(from));
            views.setInt(R.id.widget_avatar, "setColorFilter", AVATAR_COLORS[Math.floorMod(from.hashCode(), AVATAR_COLORS.length)]);
        } else {
            views.setViewVisibility(R.id.widget_unread, unread ? View.VISIBLE : View.INVISIBLE);
        }
        Intent click = WidgetViews.mailExtras(new Intent(), json.optString("id"), content.path());
        return new WidgetViews.Item(views, click, rich ? RICH_ROW_DP : COMPACT_ROW_DP);
    }

    private static String subject(Context context, JSONObject json) {
        String subject = json.optString("subject").trim();
        return subject.isEmpty() ? context.getString(R.string.widget_no_subject) : subject;
    }

    private static String count(int value, int max) {
        return value > max ? max + "+" : String.valueOf(value);
    }

    /** 名前の頭文字。「"」や「[」などの記号は飛ばす。 */
    static String initial(String name) {
        for (int index = 0; index < name.length(); ) {
            int point = name.codePointAt(index);
            if (Character.isLetterOrDigit(point)) {
                return new String(Character.toChars(point)).toUpperCase(Locale.ROOT);
            }
            index += Character.charCount(point);
        }
        return "?";
    }
}
