package jp.lunaproject.orbit.mail;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * 「予定」のウィジェット。今日とこれから 2 週間の予定 (この端末で表示しているカレンダーだけ)。
 * 小は今日の日付と次の予定 (高さが足りなければ予定の数だけ)、中は日付と一覧、大は今月のカレンダーと一覧。
 */
public class AgendaWidget extends AppWidgetProvider {

    private static final SizeF TINY = new SizeF(110, 110);
    private static final SizeF SMALL = new SizeF(110, 136);
    private static final SizeF MEDIUM = new SizeF(210, 110);
    private static final SizeF LARGE = new SizeF(210, 300);

    /** 並べる日数 (今日を含む) と行の数の上限。 */
    private static final int DAYS = 15;
    private static final int MAX_ITEMS = 30;

    /** 見出しと余白の高さ (大は今月のカレンダーを除く)。 */
    private static final int MEDIUM_CHROME_DP = 24;
    private static final int LARGE_CHROME_DP = 66;
    private static final int WEEK_DP = 22;
    private static final int DAY_DP = 23;
    private static final int EVENT_DP = 41;

    static final int[] WEEKDAY_IDS = {
        R.id.widget_weekday_0, R.id.widget_weekday_1, R.id.widget_weekday_2, R.id.widget_weekday_3,
        R.id.widget_weekday_4, R.id.widget_weekday_5, R.id.widget_weekday_6,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Widgets.refresh(context, WidgetKind.AGENDA, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        Widgets.render(context);
    }

    /** 描くのに使う内容。大きさごとに同じものを使う。 */
    private static final class Content {

        final Context context;
        /** 予定の代わりに出す文 (予定を出せるなら null)。 */
        final String message;
        final WidgetDates dates;
        final List<WidgetAgenda.Event> events;
        final long now;
        final long today;

        Content(Context context, long now) {
            this.context = context;
            this.now = now;
            JSONObject data = WidgetStore.data(context, WidgetKind.AGENDA);
            this.message = WidgetViews.message(context, WidgetKind.AGENDA, data);
            JSONObject shown = message == null ? data : null;
            this.dates = new WidgetDates(TimeZone.getDefault(), shown == null ? null : shown.optJSONObject("dateFormat"));
            this.today = dates.dayOf(now);
            this.events = shown == null ? new ArrayList<>() : WidgetAgenda.parse(shown, WidgetStore.calendars(context), dates);
        }

        List<WidgetAgenda.Row> rowsOn(long day) {
            return WidgetAgenda.rowsOn(events, day, now, dates, context.getString(R.string.widget_no_title));
        }

        RemoteViews views(int layout) {
            return new RemoteViews(context.getPackageName(), layout);
        }
    }

    static RemoteViews build(Context context, Bundle options, long now) {
        Content content = new Content(context, now);
        Map<SizeF, WidgetViews.Layout> sizes = new LinkedHashMap<>();
        sizes.put(TINY, (height) -> small(content, false));
        sizes.put(SMALL, (height) -> small(content, true));
        sizes.put(MEDIUM, (height) -> medium(content, height));
        sizes.put(LARGE, (height) -> large(content, height));
        return WidgetViews.responsive(context, options, sizes);
    }

    private static RemoteViews small(Content content, boolean showNext) {
        RemoteViews views = content.views(R.layout.widget_agenda_small);
        openCalendarOn(content.context, views, android.R.id.background);
        setDate(content, views);
        List<WidgetAgenda.Row> rows = content.rowsOn(content.today);
        boolean empty = rows.isEmpty();
        views.setViewVisibility(R.id.widget_content, empty ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_message, empty ? View.VISIBLE : View.GONE);
        // 高さが足りないときは、曜日 (予定を出せないときは日付も) の代わりに文を出す。
        views.setViewVisibility(R.id.widget_weekday, empty && !showNext ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_day, content.message != null && !showNext ? View.GONE : View.VISIBLE);
        if (empty) {
            views.setTextViewText(
                R.id.widget_message,
                content.message != null ? content.message : content.context.getString(R.string.widget_no_events_today)
            );
            return views;
        }
        views.setViewVisibility(R.id.widget_row, showNext ? View.VISIBLE : View.GONE);
        if (!showNext) {
            views.setTextViewText(R.id.widget_more, content.context.getString(R.string.widget_event_count, rows.size()));
            return views;
        }
        WidgetAgenda.Row next = next(rows);
        setEvent(views, next);
        views.setOnClickPendingIntent(
            R.id.widget_row,
            WidgetViews.activity(
                content.context,
                WidgetViews.REQUEST_EVENT_ROW,
                WidgetViews.openUrl(content.context, Intent.ACTION_VIEW, url(content.context, next.event))
            )
        );
        views.setViewVisibility(R.id.widget_more, rows.size() > 1 ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.widget_more, content.context.getString(R.string.widget_more, rows.size() - 1));
        return views;
    }

    /** 1 件だけ出すときは、時刻のある予定を終日の予定より先にする。 */
    private static WidgetAgenda.Row next(List<WidgetAgenda.Row> rows) {
        for (WidgetAgenda.Row row : rows) {
            if (!row.event.allDay) return row;
        }
        return rows.get(0);
    }

    private static RemoteViews medium(Content content, int height) {
        RemoteViews views = content.views(R.layout.widget_agenda_medium);
        setDate(content, views);
        setList(content, views, false, height - MEDIUM_CHROME_DP);
        return views;
    }

    private static RemoteViews large(Content content, int height) {
        RemoteViews views = content.views(R.layout.widget_agenda_large);
        views.setTextViewText(R.id.widget_title, WidgetDates.monthTitle(content.today));
        int weeks = setMonth(content, views);
        setList(content, views, true, height - LARGE_CHROME_DP - (weeks + 1) * WEEK_DP);
        return views;
    }

    private static void setDate(Content content, RemoteViews views) {
        views.setTextViewText(R.id.widget_weekday, WidgetDates.weekdayName(content.today));
        views.setTextViewText(R.id.widget_day, String.valueOf(WidgetDates.ymd(content.today)[2]));
    }

    /** 予定の一覧と、カレンダーを開く・予定を作る操作。labelToday は今日にも日付の見出しを付けるか。 */
    private static void setList(Content content, RemoteViews views, boolean labelToday, int availableDp) {
        Context context = content.context;
        openCalendarOn(context, views, android.R.id.background);
        views.setViewVisibility(R.id.widget_action, content.message == null ? View.VISIBLE : View.GONE);
        views.setOnClickPendingIntent(
            R.id.widget_action,
            WidgetViews.activity(
                context,
                WidgetViews.REQUEST_CALENDAR,
                WidgetViews.openUrl(context, Intent.ACTION_VIEW, Uri.parse(context.getString(R.string.custom_url_scheme) + "://calendar/new"))
            )
        );
        WidgetViews.setStatus(context, views, WidgetKind.AGENDA, content.dates, content.message == null, content.now);

        List<WidgetViews.Item> items = new ArrayList<>();
        boolean any = false;
        for (long day = content.today; day < content.today + DAYS && items.size() < MAX_ITEMS; day++) {
            List<WidgetAgenda.Row> rows = content.rowsOn(day);
            if (day == content.today) {
                if (labelToday) items.add(label(content, content.dates.todayLabel(day), R.color.widget_calendar));
                if (rows.isEmpty()) {
                    items.add(label(content, context.getString(R.string.widget_no_events_today), R.color.widget_muted));
                }
            } else if (!rows.isEmpty()) {
                items.add(label(content, content.dates.dayLabel(day, content.today), R.color.widget_muted));
            }
            for (WidgetAgenda.Row row : rows) {
                any = true;
                RemoteViews event = content.views(R.layout.widget_agenda_event);
                setEvent(event, row);
                items.add(new WidgetViews.Item(event, new Intent().setData(url(context, row.event)), EVENT_DP));
            }
        }
        if (!any) {
            WidgetViews.setMessage(views, content.message != null ? content.message : context.getString(R.string.widget_no_events));
            return;
        }
        Intent base = WidgetViews.open(context).setAction(Intent.ACTION_VIEW);
        WidgetViews.setItems(context, views, items, 2, base, WidgetViews.REQUEST_EVENT_ROW, availableDp);
    }

    private static WidgetViews.Item label(Content content, String text, int color) {
        RemoteViews views = content.views(R.layout.widget_agenda_day);
        views.setTextViewText(R.id.widget_label, text);
        WidgetViews.setTextColor(content.context, views, R.id.widget_label, color);
        return new WidgetViews.Item(views, null, DAY_DP);
    }

    private static void setEvent(RemoteViews views, WidgetAgenda.Row row) {
        views.setInt(R.id.widget_bar, "setColorFilter", row.event.color);
        views.setTextViewText(R.id.widget_event_title, row.title);
        views.setTextViewText(R.id.widget_event_detail, row.detail());
    }

    /** 今月のカレンダー (日曜始まり)。週の数を返す。 */
    private static int setMonth(Content content, RemoteViews views) {
        WidgetMonth month = WidgetMonth.of(content.today);
        views.removeAllViews(R.id.widget_month);
        views.addView(R.id.widget_month, weekdayNames(content.context, month.start));
        for (long sunday = month.start; sunday < month.end(); sunday += 7) {
            views.addView(R.id.widget_month, dates(content.context, sunday, month, content.today, Collections.emptySet()));
        }
        return month.weeks;
    }

    /** 曜日の行。 */
    static RemoteViews weekdayNames(Context context, long sunday) {
        RemoteViews names = new RemoteViews(context.getPackageName(), R.layout.widget_agenda_week);
        for (int index = 0; index < 7; index++) {
            names.setTextViewText(WEEKDAY_IDS[index], WidgetViews.bold(WidgetDates.weekdayName(sunday + index).substring(0, 1), true));
            WidgetViews.setTextColor(context, names, WEEKDAY_IDS[index], weekdayColor(index, R.color.widget_muted));
        }
        return names;
    }

    /** 1 週の日付の行。今日は丸で囲み、month の外の日は薄く、daysOff の日は休日の色にする。 */
    static RemoteViews dates(Context context, long sunday, WidgetMonth month, long today, Set<Long> daysOff) {
        RemoteViews row = new RemoteViews(context.getPackageName(), R.layout.widget_agenda_week);
        for (int index = 0; index < 7; index++) {
            long day = sunday + index;
            int id = WEEKDAY_IDS[index];
            boolean isToday = day == today;
            row.setTextViewText(id, WidgetViews.bold(String.valueOf(WidgetDates.ymd(day)[2]), isToday));
            int color;
            if (isToday) color = R.color.widget_on_avatar;
            else if (!month.contains(day)) color = R.color.widget_other_month;
            else color = weekdayColor(daysOff.contains(day) ? 0 : index, R.color.widget_text);
            WidgetViews.setTextColor(context, row, id, color);
            if (isToday) row.setInt(id, "setBackgroundResource", R.drawable.widget_today);
        }
        return row;
    }

    private static int weekdayColor(int weekday, int fallback) {
        if (weekday == 0) return R.color.widget_sunday;
        return weekday == 6 ? R.color.widget_saturday : fallback;
    }

    private static void openCalendarOn(Context context, RemoteViews views, int id) {
        Uri calendar = CalendarNotifications.eventUri(context, null, null);
        views.setOnClickPendingIntent(
            id,
            WidgetViews.activity(context, WidgetViews.REQUEST_CALENDAR, WidgetViews.openUrl(context, Intent.ACTION_VIEW, calendar))
        );
    }

    private static Uri url(Context context, WidgetAgenda.Event event) {
        return CalendarNotifications.eventUri(context, event.eventId, event.recurrenceId);
    }
}
