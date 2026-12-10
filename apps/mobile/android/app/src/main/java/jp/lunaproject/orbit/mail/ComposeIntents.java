package jp.lunaproject.orbit.mail;

import android.content.Intent;
import android.net.Uri;
import android.os.Parcelable;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import java.util.ArrayList;

/**
 * ほかのアプリからの「メールを書いて」(既定のメールアプリにしたとき) を、画面へ渡す形にする。
 *
 * <ul>
 *   <li>mailto: のリンク (VIEW / SENDTO)。リンクの中身は画面 (apps/web の lib/mailto.ts) が読む。</li>
 *   <li>「共有」や「メールで送る」(SEND)。あて先・件名・本文は Intent の extras で届く。</li>
 * </ul>
 *
 * 添付ファイル (EXTRA_STREAM) はまだ引き継げないので、届いたことだけを伝える (画面が知らせる)。
 * 「既定のメールアプリを選ぶ」で出した選択画面から来たもの ({@link #EXTRA_CHOOSE_ONLY}) は、作成画面を開かない。
 */
final class ComposeIntents {

    /** 既定のメールアプリを選ぶためだけに出した Intent の印 (AppShellPlugin.openDefaultMailAppSettings)。 */
    static final String EXTRA_CHOOSE_ONLY = "jp.lunaproject.orbit.extra.CHOOSE_DEFAULT_ONLY";

    /** 長すぎる値は受け付けない (おかしな呼び出しで画面を固めない)。 */
    private static final int MAX_LENGTH = 64 * 1024;

    private ComposeIntents() {}

    /** メールを書く Intent なら、画面へ渡す中身を返す。そうでなければ null。 */
    static JSObject parse(Intent intent) {
        if (intent == null) return null;
        String action = intent.getAction();
        if (action == null) return null;
        if (intent.getBooleanExtra(EXTRA_CHOOSE_ONLY, false)) return null;
        Uri data = intent.getData();
        boolean mailto = data != null && "mailto".equalsIgnoreCase(data.getScheme());
        boolean send = Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action);
        if (Intent.ACTION_VIEW.equals(action) || Intent.ACTION_SENDTO.equals(action)) {
            if (!mailto) return null;
        } else if (!send) {
            return null;
        }

        JSObject request = new JSObject();
        if (mailto) {
            String url = data.toString();
            if (url.length() > MAX_LENGTH) return null;
            request.put("url", url);
        }
        request.put("to", list(intent.getStringArrayExtra(Intent.EXTRA_EMAIL)));
        request.put("cc", list(intent.getStringArrayExtra(Intent.EXTRA_CC)));
        request.put("bcc", list(intent.getStringArrayExtra(Intent.EXTRA_BCC)));
        String subject = text(intent.getStringExtra(Intent.EXTRA_SUBJECT));
        if (subject != null) request.put("subject", subject);
        CharSequence body = intent.getCharSequenceExtra(Intent.EXTRA_TEXT);
        String bodyText = body == null ? null : text(body.toString());
        if (bodyText != null) request.put("body", bodyText);
        if (send && hasStream(intent)) request.put("attachmentsDropped", true);
        return request;
    }

    private static String text(String value) {
        if (value == null) return null;
        return value.length() > MAX_LENGTH ? value.substring(0, MAX_LENGTH) : value;
    }

    private static JSArray list(String[] values) {
        JSArray array = new JSArray();
        if (values == null) return array;
        for (String value : values) {
            String item = text(value);
            if (item != null && !item.trim().isEmpty()) array.put(item);
        }
        return array;
    }

    @SuppressWarnings("deprecation")
    private static boolean hasStream(Intent intent) {
        try {
            if (Intent.ACTION_SEND_MULTIPLE.equals(intent.getAction())) {
                ArrayList<Parcelable> streams = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                return streams != null && !streams.isEmpty();
            }
            Parcelable stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            return stream != null;
        } catch (RuntimeException error) {
            // 読めない中身 (ほかのアプリの独自の型など) は、添付があるものとして扱う。
            return true;
        }
    }
}
