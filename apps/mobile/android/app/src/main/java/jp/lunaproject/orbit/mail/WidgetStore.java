package jp.lunaproject.orbit.mail;

import android.content.Context;
import android.content.SharedPreferences;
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
    }

    private static final String PREFERENCES = "orbit_widgets";
    private static final String KEY_CALENDARS = "calendars";

    private WidgetStore() {}

    private static SharedPreferences preferences(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFERENCES, Context.MODE_PRIVATE);
    }

    /** 取得した内容。無ければ null。 */
    static JSONObject data(Context context, WidgetKind kind) {
        String stored = preferences(context).getString(kind.key, null);
        return stored == null ? null : parse(stored);
    }

    /** 最後に取得できた時刻。 */
    static long updatedAt(Context context, WidgetKind kind) {
        return preferences(context).getLong(kind.key + ".at", 0);
    }

    static Status status(Context context, WidgetKind kind) {
        try {
            return Status.valueOf(preferences(context).getString(kind.key + ".status", Status.NONE.name()));
        } catch (IllegalArgumentException error) {
            return Status.NONE;
        }
    }

    static void saveData(Context context, WidgetKind kind, String json, long now) {
        preferences(context)
            .edit()
            .putString(kind.key, json)
            .putLong(kind.key + ".at", now)
            .putString(kind.key + ".status", Status.OK.name())
            .apply();
    }

    /** 取得できなかったことを覚える。ログインの期限切れでは、前の内容も消す。 */
    static void saveFailure(Context context, WidgetKind kind, Status status) {
        SharedPreferences.Editor editor = preferences(context).edit().putString(kind.key + ".status", status.name());
        if (status == Status.UNAUTHORIZED) editor.remove(kind.key).remove(kind.key + ".at");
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
