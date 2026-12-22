package jp.lunaproject.orbit.mail;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** ウィジェットの表示が変わる時刻 (今日の予定の終わり、0 時) の合図 (Widgets が AlarmManager に登録する)。 */
public class WidgetTickReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Widgets.ACTION_TICK.equals(intent.getAction())) Widgets.render(context);
    }
}
