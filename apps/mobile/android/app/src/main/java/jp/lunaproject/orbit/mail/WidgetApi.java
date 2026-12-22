package jp.lunaproject.orbit.mail;

import android.net.Uri;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** ウィジェットに出す内容をサーバーから取得する (apps/api の routes/widgets.ts)。 */
final class WidgetApi {

    /** 取得できなかった理由。 */
    static final class Failure extends Exception {

        final WidgetStore.Status status;

        Failure(WidgetStore.Status status) {
            super(status.name());
            this.status = status;
        }
    }

    /** BroadcastReceiver の goAsync は 10 秒ほどで打ち切られるので、つなぐのと待つのを合わせて収める。 */
    private static final int CONNECT_TIMEOUT_MS = 4_000;
    private static final int READ_TIMEOUT_MS = 5_000;
    private static final int MAX_BYTES = 1024 * 1024;

    /** 読む予定の日数 (今日を含む)。 */
    private static final int AGENDA_DAYS = 15;

    private WidgetApi() {}

    // どれも、応答の JSON を返す (中身が JSON のオブジェクトであることは確かめてある)。

    /** フォルダの未読数と新しいメール。source が null なら、全アカウントの受信トレイ。 */
    static String mail(SharedConfig config, String source) throws Failure {
        if (source == null) return get(config, "/v1/widgets/mail");
        String path = new Uri.Builder().path("/v1/widgets/mail").appendQueryParameter("source", source).build().toString();
        String body = get(config, path);
        // 古いサーバーは source を知らず、全アカウントの受信トレイを返す。選んだフォルダの内容として出さない。
        if (!hasSource(body)) throw new Failure(WidgetStore.Status.UNSUPPORTED);
        return body;
    }

    /** 「メール」に出せるフォルダの一覧。 */
    static String mailSources(SharedConfig config) throws Failure {
        return get(config, "/v1/widgets/mail/sources");
    }

    static String agenda(SharedConfig config, WidgetDates dates, long now) throws Failure {
        return get(config, agendaPath(dates, now));
    }

    static String month(SharedConfig config, WidgetDates dates, WidgetMonth month) throws Failure {
        return get(config, monthPath(dates, month));
    }

    private static boolean hasSource(String body) throws Failure {
        try {
            return new JSONObject(body).optJSONObject("source") != null;
        } catch (JSONException error) {
            throw new Failure(WidgetStore.Status.FAILED);
        }
    }

    private static String agendaPath(WidgetDates dates, long now) {
        long today = dates.dayOf(now);
        return rangePath("/v1/widgets/agenda", today, today + AGENDA_DAYS, dates);
    }

    /** 月のカレンダーに出す、前後の月の日も含む週の予定。 */
    private static String monthPath(WidgetDates dates, WidgetMonth month) {
        return rangePath("/v1/widgets/month", month.start, month.end(), dates);
    }

    private static String rangePath(String path, long from, long to, WidgetDates dates) {
        return new Uri.Builder()
            .path(path)
            .appendQueryParameter("from", WidgetDates.isoDay(from))
            .appendQueryParameter("to", WidgetDates.isoDay(to))
            .appendQueryParameter("timeZone", dates.zone.getID())
            .build()
            .toString();
    }

    private static String get(SharedConfig config, String path) throws Failure {
        HttpURLConnection connection = null;
        try {
            URL target = new URL(config.serverUrl.replaceAll("/+$", "") + path);
            String protocol = target.getProtocol();
            if (!"https".equals(protocol) && !"http".equals(protocol)) throw new Failure(WidgetStore.Status.FAILED);
            connection = (HttpURLConnection) target.openConnection();
            // 転送先へログインのトークンを持ち出さない。
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setRequestProperty("Authorization", "Bearer " + config.sessionToken);
            connection.setRequestProperty("Accept", "application/json");
            int code = connection.getResponseCode();
            if (code == 401) throw new Failure(WidgetStore.Status.UNAUTHORIZED);
            if (code == 404) throw new Failure(notFound(connection));
            if (code != 200) throw new Failure(WidgetStore.Status.FAILED);
            try (InputStream in = connection.getInputStream()) {
                String body = read(in);
                new JSONObject(body);
                return body;
            }
        } catch (IOException | JSONException | RuntimeException error) {
            throw new Failure(WidgetStore.Status.FAILED);
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** 404 が、選んだフォルダが無いためか、サーバーが古いためか。 */
    private static WidgetStore.Status notFound(HttpURLConnection connection) throws IOException {
        try (InputStream in = connection.getErrorStream()) {
            boolean missing = in != null && "source_not_found".equals(new JSONObject(read(in)).optString("error"));
            return missing ? WidgetStore.Status.MISSING : WidgetStore.Status.UNSUPPORTED;
        } catch (JSONException error) {
            return WidgetStore.Status.UNSUPPORTED;
        }
    }

    private static String read(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buffer = new byte[8192];
        int read;
        while ((read = in.read(buffer)) != -1) {
            out.write(buffer, 0, read);
            if (out.size() > MAX_BYTES) throw new IOException("too large");
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
