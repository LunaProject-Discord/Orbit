package jp.lunaproject.orbit.mail;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProviderInfo;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Bundle;
import android.view.LayoutInflater;
import android.view.View;
import android.view.ViewGroup;
import android.view.Window;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 「メール」のウィジェットに出すフォルダを選ぶ画面。ウィジェットを置くときにホームのアプリが開く。
 * 置いたあとは、長押しの「設定」(Android 12 以降) か、フォルダが無くなったウィジェットを押して開く。
 * 押すとすぐに決まる。選ばずに戻ると、置くのをやめる (選び直しなら、前のまま)。
 */
public class MailWidgetConfigActivity extends Activity {

    private static final int INDENT_DP = 20;

    private final Adapter adapter = new Adapter();
    private int widgetId = AppWidgetManager.INVALID_APPWIDGET_ID;
    private String selected;
    private boolean loading = false;

    private ListView list;
    private View panel;
    private View progress;
    private TextView message;
    private Button action;
    private Button fallback;

    /** ウィジェットから選び直すときの Intent。 */
    static Intent intent(Context context, int widgetId) {
        return new Intent(context, MailWidgetConfigActivity.class)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK)
            .putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        widgetId = getIntent().getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, AppWidgetManager.INVALID_APPWIDGET_ID);
        // 選ばずに戻ったら、ホームのアプリが置くのをやめる。
        setResult(RESULT_CANCELED, result());
        if (!isMailWidget()) {
            finish();
            return;
        }
        String source = MailSources.selected(this, widgetId);
        selected = source == null ? MailSources.INBOX : source;

        setContentView(R.layout.widget_config);
        matchSystemBars();
        list = findViewById(R.id.widget_config_list);
        panel = findViewById(R.id.widget_config_panel);
        progress = findViewById(R.id.widget_config_progress);
        message = findViewById(R.id.widget_config_message);
        action = findViewById(R.id.widget_config_action);
        fallback = findViewById(R.id.widget_config_fallback);
        list.setAdapter(adapter);
        list.setOnItemClickListener((parent, view, position, id) -> choose(adapter.rows.get(position).key));
        fallback.setOnClickListener((view) -> choose(null));
    }

    @Override
    protected void onStart() {
        super.onStart();
        // ログインしに行って戻ってきたときも、ここで読み直す。
        if (!isFinishing() && adapter.rows.isEmpty()) load();
    }

    private Intent result() {
        return new Intent().putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
    }

    /** このアプリの「メール」のウィジェットか (ホームのアプリ以外からも開けるので確かめる)。 */
    private boolean isMailWidget() {
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        AppWidgetProviderInfo info = manager == null ? null : manager.getAppWidgetInfo(widgetId);
        return info != null && new ComponentName(this, MailWidget.class).equals(info.provider);
    }

    /** ステータスバーとナビゲーションバーを、画面の背景に合わせる。 */
    private void matchSystemBars() {
        Window window = getWindow();
        int night = getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK;
        int flags = 0;
        window.setStatusBarColor(getColor(R.color.app_background));
        if (night != Configuration.UI_MODE_NIGHT_YES) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
        // Android 8.0 以前は、ナビゲーションバーのボタンが白のまま変えられないので、黒い背景を残す。
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            window.setNavigationBarColor(getColor(R.color.app_background));
            if (night != Configuration.UI_MODE_NIGHT_YES) flags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
        }
        window.getDecorView().setSystemUiVisibility(flags);
    }

    private void load() {
        if (loading) return;
        SharedConfig config = SharedConfig.load(this);
        if (!config.usable()) {
            showFailure(WidgetStore.Status.UNAUTHORIZED);
            return;
        }
        loading = true;
        show(progress);
        new Thread(() -> {
            List<MailSources.Row> rows = null;
            WidgetStore.Status failure = null;
            try {
                rows = MailSources.rows(new JSONObject(WidgetApi.mailSources(config)));
            } catch (WidgetApi.Failure error) {
                failure = error.status;
            } catch (JSONException error) {
                failure = WidgetStore.Status.FAILED;
            }
            List<MailSources.Row> loaded = rows;
            WidgetStore.Status reason = failure;
            runOnUiThread(() -> {
                loading = false;
                if (isFinishing() || isDestroyed()) return;
                if (loaded == null || loaded.isEmpty()) showFailure(reason);
                else showRows(loaded);
            });
        }, "orbit-widget-config").start();
    }

    private void show(View shown) {
        for (View view : new View[] { list, panel, progress }) {
            view.setVisibility(view == shown ? View.VISIBLE : View.GONE);
        }
    }

    private void showRows(List<MailSources.Row> rows) {
        adapter.rows = rows;
        adapter.notifyDataSetChanged();
        show(list);
        for (int index = 0; index < rows.size(); index++) {
            // 選んであるフォルダが見えるところから始める (上に何行か残す)。
            if (selected.equals(rows.get(index).key)) list.setSelection(Math.max(0, index - 3));
        }
    }

    /** 一覧を出せないとき。全アカウントの受信トレイなら、一覧が無くても選べる。 */
    private void showFailure(WidgetStore.Status reason) {
        boolean signedOut = reason == WidgetStore.Status.UNAUTHORIZED;
        boolean unsupported = reason == WidgetStore.Status.UNSUPPORTED;
        message.setText(
            signedOut ? R.string.widget_signed_out : unsupported ? R.string.widget_unsupported : R.string.widget_failed
        );
        action.setText(signedOut ? R.string.widget_config_open_app : R.string.widget_config_retry);
        action.setOnClickListener((view) -> {
            if (signedOut) startActivity(WidgetViews.open(this).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
            else load();
        });
        show(panel);
    }

    private void choose(String source) {
        Widgets.selectMailSource(this, widgetId, source);
        setResult(RESULT_OK, result());
        finish();
    }

    private static int icon(String role) {
        if (role == null) return R.drawable.widget_folder;
        switch (role) {
            case "inbox":
                return R.drawable.widget_folder_inbox;
            case "flagged":
                return R.drawable.widget_folder_star;
            case "sent":
                return R.drawable.widget_folder_sent;
            case "archive":
                return R.drawable.widget_folder_archive;
            case "all":
                return R.drawable.widget_folder_all;
            case "junk":
                return R.drawable.widget_folder_junk;
            case "trash":
                return R.drawable.widget_folder_trash;
            case "unified":
                return R.drawable.widget_folder_unified;
            default:
                return R.drawable.widget_folder;
        }
    }

    /** 見出しとフォルダの行。 */
    private final class Adapter extends BaseAdapter {

        List<MailSources.Row> rows = new ArrayList<>();

        @Override
        public int getCount() {
            return rows.size();
        }

        @Override
        public Object getItem(int position) {
            return rows.get(position);
        }

        @Override
        public long getItemId(int position) {
            return position;
        }

        @Override
        public int getViewTypeCount() {
            return 2;
        }

        @Override
        public int getItemViewType(int position) {
            return isEnabled(position) ? 1 : 0;
        }

        @Override
        public boolean areAllItemsEnabled() {
            return false;
        }

        /** 見出しは押せない。 */
        @Override
        public boolean isEnabled(int position) {
            return rows.get(position).key != null;
        }

        @Override
        public View getView(int position, View reused, ViewGroup parent) {
            MailSources.Row row = rows.get(position);
            boolean item = row.key != null;
            View view = reused != null
                ? reused
                : LayoutInflater.from(parent.getContext()).inflate(
                    item ? R.layout.widget_config_item : R.layout.widget_config_group,
                    parent,
                    false
                );
            if (item) bindItem(view, row);
            else bindGroup(view, row);
            return view;
        }

        private void bindItem(View view, MailSources.Row row) {
            boolean chosen = row.key.equals(selected);
            float density = getResources().getDisplayMetrics().density;
            View indent = view.findViewById(R.id.widget_config_indent);
            ViewGroup.LayoutParams params = indent.getLayoutParams();
            // 深いフォルダでも、名前が読める幅を残す。
            params.width = Math.round(Math.min(row.depth, 5) * INDENT_DP * density);
            indent.setLayoutParams(params);
            ((ImageView) view.findViewById(R.id.widget_config_icon)).setImageResource(icon(row.role));
            TextView title = view.findViewById(R.id.widget_config_title);
            title.setText(WidgetViews.bold(row.title, chosen));
            view.findViewById(R.id.widget_config_check).setVisibility(chosen ? View.VISIBLE : View.INVISIBLE);
        }

        private void bindGroup(View view, MailSources.Row row) {
            setText(view.findViewById(R.id.widget_config_category), row.category);
            setText(view.findViewById(R.id.widget_config_title), row.title);
            setText(view.findViewById(R.id.widget_config_detail), row.detail);
            view.findViewById(R.id.widget_config_divider).setVisibility(
                row.divider || row.category != null ? View.VISIBLE : View.GONE
            );
        }

        private void setText(TextView view, String text) {
            view.setText(text);
            view.setVisibility(text == null ? View.GONE : View.VISIBLE);
        }
    }
}
