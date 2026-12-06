package jp.lunaproject.orbit.mail;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * 予約したリマインダーの時刻が来たときの受け口 (ReminderScheduler が AlarmManager に登録する)。
 * 中身は Intent ではなく保存した一覧から読む。取り消し・ログアウトのあとに残ったアラームが
 * 来ても、一覧に無ければ何も出さない。
 *
 * デスクトップ版を使っている間はスマホに通知しない設定 (@orbit/core の desktop-presence.ts) のため、
 * 出す前にサーバーへ「いま止めているか」を聞く。サーバーから送る通知はサーバーが止めるが、
 * 端末で予約したリマインダーは端末が止めるしかない。聞けなければ (圏外など) 出す。
 */
public class ReminderReceiver extends BroadcastReceiver {

    /** サーバーに聞くときの待ち時間。BroadcastReceiver の goAsync は 10 秒ほどで打ち切られる。 */
    private static final int QUIET_TIMEOUT_MS = 4_000;
    private static final String MOBILE_QUIET_PATH = "/v1/presence/mobile-quiet";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (!ReminderScheduler.ACTION_FIRE.equals(intent.getAction())) return;
        String tag = intent.getStringExtra(ReminderScheduler.EXTRA_TAG);
        if (tag == null) return;
        ReminderScheduler.Item item = ReminderScheduler.take(context, tag);
        if (item == null) return;
        // ログアウトしていれば出さない (予約は clear で消えているはずだが、念のため)。
        SharedConfig config = SharedConfig.load(context);
        if (!config.usable()) {
            ReminderScheduler.clear(context);
            return;
        }
        if (CalendarNotifications.handledByOtherApp(context)) return;
        long now = System.currentTimeMillis();
        // Doze などで大きく遅れたもの・予定が終わったものは出さない (設計 2.1)。
        if (item.stale(now)) return;
        // 同じ tag の FCM が先に届いて出ていれば、出し直さない。
        if (CalendarNotifications.wasShownRecently(context, item, now)) return;

        final Context app = context.getApplicationContext();
        final PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                if (!mobileQuiet(config)) CalendarNotifications.showReminder(app, item);
            } finally {
                pending.finish();
            }
        }, "orbit-reminder").start();
    }

    /** いまスマホへの通知を止めているか (デスクトップ版を使っている間)。分からなければ false。 */
    static boolean mobileQuiet(SharedConfig config) {
        HttpURLConnection connection = null;
        try {
            URL target = new URL(trimSlash(config.serverUrl) + MOBILE_QUIET_PATH);
            String protocol = target.getProtocol();
            if (!"https".equals(protocol) && !"http".equals(protocol)) return false;
            connection = (HttpURLConnection) target.openConnection();
            // 転送先へログインのトークンを持ち出さない。
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(QUIET_TIMEOUT_MS);
            connection.setReadTimeout(QUIET_TIMEOUT_MS);
            connection.setRequestProperty("Authorization", "Bearer " + config.sessionToken);
            connection.setRequestProperty("Accept", "application/json");
            if (connection.getResponseCode() != 200) return false;
            try (InputStream in = connection.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buffer = new byte[1024];
                int total = 0;
                int read;
                while ((read = in.read(buffer)) != -1 && total < 4096) {
                    out.write(buffer, 0, read);
                    total += read;
                }
                JSONObject body = new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
                return body.optBoolean("quiet", false);
            }
        } catch (Exception e) {
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    private static String trimSlash(String url) {
        String value = url;
        while (value.endsWith("/")) value = value.substring(0, value.length() - 1);
        return value;
    }
}
