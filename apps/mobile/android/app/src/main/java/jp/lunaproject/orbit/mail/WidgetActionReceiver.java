package jp.lunaproject.orbit.mail;

import android.appwidget.AppWidgetManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import java.util.List;

/** ウィジェットの中のボタンのうち、画面を開かないもの (月のカレンダーの前後の月への移動)。 */
public class WidgetActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context context, Intent intent) {
        Uri target = intent.getData();
        if (!Widgets.ACTION_SHOW_MONTH.equals(intent.getAction()) || target == null) return;
        // orbit-widget://month/<ウィジェットの ID>/<2026-12>
        List<String> path = target.getPathSegments();
        WidgetMonth month = path.size() == 2 ? WidgetMonth.parse(path.get(1)) : null;
        if (month == null) return;
        int id;
        try {
            id = Integer.parseInt(path.get(0));
        } catch (NumberFormatException error) {
            return;
        }
        if (id != AppWidgetManager.INVALID_APPWIDGET_ID) Widgets.showMonth(context, id, month, goAsync());
    }
}
