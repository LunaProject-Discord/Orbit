package jp.lunaproject.orbit.mail;

import android.content.Context;
import android.content.SharedPreferences;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * ウィジェットに出す内容の控え。端末を再起動したときや圏外のときも、前に取得した内容を出す。
 * メールの件名や予定が入るので、ログアウトしたときと別の利用者に替わったときに消す
 * (このアプリの保存先はバックアップの対象にしていない)。
 */
final class WidgetStore {

    /** 直前の取得の結果。 */
    enum Status {
        /** まだ取得していない。 */
        NONE,
        OK,
        /** つながらない、サーバーの失敗。 */
        FAILED,
        /** ログインの期限切れ。 */
        UNAUTHORIZED,
        /** サーバーが古く、ウィジェットの口が無い。 */
        UNSUPPORTED,
        /** 選んだフォルダが無くなった (「メール」だけ)。 */
        MISSING,
    }

    private static final String PREFERENCES = "orbit_widgets";
    private static final String KEY_CALENDARS = "calendars";
    private static final String KEY_SHOWN_MONTH = "shownMonth.";

    private WidgetStore() {}

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    // key は、控えの名前。種類に 1 つなら WidgetKind.key、「メール」はフォルダごとに分ける (MailSources.dataKey)。

    static JSONObject data(Context context, WidgetKind kind) {
        return data(context, kind.key);
    }

    /** 取得した内容。無ければ null。 */
    static JSONObject data(Context context, String key) {
        String stored = preferences(context).getString(key, null);
        return stored == null ? null : parse(stored);
    }

    /** 最後に取得できた時刻。 */
    static long updatedAt(Context context, String key) {
        return preferences(context).getLong(key + ".at", 0);
    }

    static Status status(Context context, String key) {
        try {
            return Status.valueOf(preferences(context).getString(key + ".status", Status.NONE.name()));
        } catch (IllegalArgumentException error) {
            return Status.NONE;
        }
    }

    static void saveData(Context context, String key, String json, long now) {
        preferences(context)
            .edit()
            .putString(key, json)
            .putLong(key + ".at", now)
            .putString(key + ".status", Status.OK.name())
            .apply();
    }

    /** 取得できなかったことを覚える。ログインの期限切れとフォルダが無いときは、前の内容も消す。 */
    static void saveFailure(Context context, String key, Status status) {
        SharedPreferences.Editor editor = preferences(context).edit().putString(key + ".status", status.name());
        if (status == Status.UNAUTHORIZED || status == Status.MISSING) editor.remove(key).remove(key + ".at");
        editor.apply();
    }

    /** prefix で始まる控えのうち、keep に無いものを消す。 */
    static void retain(Context context, String prefix, Set<String> keep) {
        SharedPreferences stored = preferences(context);
        SharedPreferences.Editor editor = stored.edit();
        for (String name : stored.getAll().keySet()) {
            if (!name.startsWith(prefix)) continue;
            String key = name.replaceFirst("\\.(at|status)$", "");
            if (!keep.contains(key)) editor.remove(name);
        }
        editor.apply();
    }

    /**
     * 画面が伝えた、カレンダーごとの表示と色 (ID → { visible, color })。カレンダーの表示 / 非表示は
     * 端末ごとの設定なので、サーバーの応答だけでは分からない。
     */
    static JSONObject calendars(Context context) {
        JSONObject stored = parse(preferences(context).getString(KEY_CALENDARS, "{}"));
        return stored == null ? new JSONObject() : stored;
    }

    /** 変わっていれば true。 */
    static boolean saveCalendars(Context context, JSONObject calendars) {
        String next = calendars.toString();
        if (next.equals(preferences(context).getString(KEY_CALENDARS, null))) return false;
        preferences(context).edit().putString(KEY_CALENDARS, next).apply();
        return true;
    }

    // -----------------------------------------------------------------------
    // 月のカレンダー
    // -----------------------------------------------------------------------

    /** 矢印で移した月 ("2026-12")。移していないか、移したのが今日でなければ null。 */
    static String month(Context context, int id, long today) {
        String[] stored = preferences(context).getString(KEY_SHOWN_MONTH + id, "").split("@");
        return stored.length == 2 && stored[1].equals(String.valueOf(today)) ? stored[0] : null;
    }

    /** 出す月を覚える。month が null なら忘れる。 */
    static void saveMonth(Context context, int id, String month, long today) {
        SharedPreferences.Editor editor = preferences(context).edit();
        if (month == null) editor.remove(KEY_SHOWN_MONTH + id);
        else editor.putString(KEY_SHOWN_MONTH + id, month + "@" + today);
        editor.apply();
    }

    static void clear(Context context) {
        preferences(context).edit().clear().apply();
    }

    private static JSONObject parse(String json) {
        try {
            return new JSONObject(json);
        } catch (JSONException error) {
            return null;
        }
    }
}
