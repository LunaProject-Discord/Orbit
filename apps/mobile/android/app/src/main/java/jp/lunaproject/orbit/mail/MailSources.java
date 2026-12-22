package jp.lunaproject.orbit.mail;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 「メール」のウィジェットに出すフォルダ。サーバーの一覧 (GET /v1/widgets/mail/sources) の key を、
 * ウィジェットごとに覚える。選んでいないウィジェット (選ぶ機能ができる前に置いたものなど) は、
 * 全アカウントの受信トレイを出す。
 *
 * 覚えるのは key (種類と ID) だけで、名前は入らない。ログインし直しても選んだものが残るよう、
 * ログアウトで消す控え (WidgetStore) とは別に置く。別の利用者でログインすると、サーバーが
 * 「無い」と答えるので、選び直すよう案内する。
 */
final class MailSources {

    /** 全アカウントの受信トレイの key。 */
    static final String INBOX = "inbox";
    /** フォルダごとの控えの名前の先頭。 */
    static final String DATA_PREFIX = WidgetKind.MAIL.key + ":";

    private static final String PREFERENCES = "orbit_widget_sources";

    private MailSources() {}

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** 選んだフォルダの key。選んでいなければ null。 */
    static String selected(Context context, int widgetId) {
        return preferences(context).getString(String.valueOf(widgetId), null);
    }

    static void select(Context context, int widgetId, String source) {
        preferences(context).edit().putString(String.valueOf(widgetId), source).apply();
    }

    static void forget(Context context, int[] widgetIds) {
        SharedPreferences.Editor editor = preferences(context).edit();
        for (int id : widgetIds) editor.remove(String.valueOf(id));
        editor.apply();
    }

    /** 控え (WidgetStore) の名前。同じフォルダを選んだウィジェットは、同じ控えを使う。 */
    static String dataKey(String source) {
        return source == null ? WidgetKind.MAIL.key : DATA_PREFIX + source;
    }

    /** 選ぶ画面の 1 行。key が null なら見出し。 */
    static final class Row {

        final String key;
        final String title;
        /** 見出しのアカウントのアドレス (無ければ null)。 */
        final String detail;
        /** 見出しの上に出すサイドバーのカテゴリの名前 (無ければ null)。 */
        final String category;
        /** 見出しの上に線を引くか (カテゴリの中身がここで終わる)。 */
        final boolean divider;
        /** 絵を選ぶための種類 (役割か "unified"。無ければ null)。 */
        final String role;
        final int depth;

        private Row(String key, String title, String detail, String category, boolean divider, String role, int depth) {
            this.key = key;
            this.title = title;
            this.detail = detail;
            this.category = category;
            this.divider = divider;
            this.role = role;
            this.depth = depth;
        }
    }

    /** サーバーの一覧を、上から順の行にする。カテゴリの名前は、そのカテゴリの初めにだけ出す。 */
    static List<Row> rows(JSONObject json) {
        List<Row> rows = new ArrayList<>();
        JSONArray groups = json.optJSONArray("groups");
        String previous = null;
        for (int index = 0; groups != null && index < groups.length(); index++) {
            JSONObject group = groups.optJSONObject(index);
            if (group == null) continue;
            String category = CalendarNotifications.optString(group, "category");
            String title = CalendarNotifications.optString(group, "title");
            boolean opens = category != null && !category.equals(previous);
            boolean closes = category == null && previous != null;
            if (title != null || opens || closes) {
                String detail = CalendarNotifications.optString(group, "detail");
                rows.add(new Row(null, title, detail, opens ? category : null, closes, null, 0));
            }
            previous = category;
            JSONArray items = group.optJSONArray("items");
            for (int at = 0; items != null && at < items.length(); at++) {
                JSONObject item = items.optJSONObject(at);
                String key = item == null ? null : CalendarNotifications.optString(item, "key");
                if (key == null) continue;
                String role = CalendarNotifications.optString(item, "role");
                rows.add(new Row(key, item.optString("title"), null, null, false, role, Math.max(0, item.optInt("depth"))));
            }
        }
        return rows;
    }
}
