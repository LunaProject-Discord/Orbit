package jp.lunaproject.orbit.mail;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.text.SpannableStringBuilder;
import android.text.Spanned;
import android.text.style.ForegroundColorSpan;
import android.view.View;
import android.widget.RemoteViews;
import java.util.List;
import java.util.Set;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * 「月のカレンダー」のウィジェット。1 か月を大きく出し、日ごとに予定の題名を並べる
 * (この端末で表示しているカレンダーだけ)。日を押すとその日を開き、上の矢印で前後の月へ移る。
 * 高さに合わせて予定の段の数を変え、題名を並べられないほど低ければ色の点にする。
 */
public class MonthWidget extends AppWidgetProvider {

    /** 上下の余白、見出し、曜日の行の高さ (widget_month.xml と widget_agenda_week.xml)。 */
    private static final int CHROME_DP = 18 + 34 + 22;
    /** 下に状態の文を出すときの高さ。 */
    private static final int STATUS_DP = 18;
    /** 日付の行 (widget_agenda_week) と、予定の 1 段 (widget_month_lane) の高さ。 */
    private static final int DATE_DP = 22;
    private static final int LANE_DP = 15;
    private static final int MAX_LANES = 8;
    /** 見出しに年まで入れると切れる幅。 */
    private static final int NARROW_DP = 290;
    /** 点で出すときの、1 日の点の数の上限。 */
    private static final int MAX_DOTS = 3;

    /** 時刻付きの予定の地の色の濃さ (画面の timedBackground の 16%) と、前後の月の帯の濃さ。 */
    private static final int TIMED_ALPHA = 41;
    private static final int OUTSIDE_ALPHA = 128;
    private static final int OUTSIDE_TIMED_ALPHA = 20;

    private static final int[] SPAN_LAYOUTS = {
        R.layout.widget_month_span_1, R.layout.widget_month_span_2, R.layout.widget_month_span_3,
        R.layout.widget_month_span_4, R.layout.widget_month_span_5, R.layout.widget_month_span_6,
        R.layout.widget_month_span_7,
    };
    private static final int[] DAY_IDS = {
        R.id.widget_day_0, R.id.widget_day_1, R.id.widget_day_2, R.id.widget_day_3,
        R.id.widget_day_4, R.id.widget_day_5, R.id.widget_day_6,
    };

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Widgets.refresh(context, WidgetKind.MONTH, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        Widgets.render(context);
    }

    @Override
    public void onDeleted(Context context, int[] ids) {
        for (int id : ids) WidgetStore.saveMonth(context, id, null, 0);
    }

    /** そのウィジェットに出す月。矢印で移した月は、その日のうちだけ覚える (次の日には今月に戻る)。 */
    static WidgetMonth shown(Context context, int id, long today) {
        WidgetMonth moved = WidgetMonth.parse(WidgetStore.month(context, id, today));
        return moved == null ? WidgetMonth.of(today) : moved;
    }

    /** 控え (WidgetStore) の名前の先頭。 */
    static final String DATA_PREFIX = "month:";

    /** 控えの名前。月ごとに分ける。 */
    static String key(WidgetMonth month) {
        return DATA_PREFIX + month.id();
    }

    /** 描くのに使う内容。大きさごとに同じものを使う。 */
    private static final class Content {

        final Context context;
        final int id;
        final long now;
        final long today;
        final WidgetMonth month;
        final WidgetDates dates;
        final boolean hasData;
        /** 予定の代わりに出す文 (予定を出せるなら null)。 */
        final String message;
        final List<WidgetAgenda.Event> events;
        final Set<Long> daysOff;

        Content(Context context, int id, long now) {
            this.context = context;
            this.id = id;
            this.now = now;
            this.today = new WidgetDates(TimeZone.getDefault(), null).dayOf(now);
            this.month = shown(context, id, today);
            JSONObject data = WidgetStore.data(context, key(month));
            this.message = WidgetViews.message(context, key(month), data);
            this.hasData = message == null;
            this.dates = new WidgetDates(TimeZone.getDefault(), hasData ? data.optJSONObject("dateFormat") : null);
            this.events = WidgetAgenda.parse(
                hasData ? data : new JSONObject(),
                WidgetStore.calendars(context),
                dates
            );
            this.daysOff = WidgetMonth.daysOff(events);
        }

        RemoteViews views(int layout) {
            return new RemoteViews(context.getPackageName(), layout);
        }
    }

    static RemoteViews build(Context context, Bundle options, int id, long now) {
        Content content = new Content(context, id, now);
        // 段の数は高さで決まるので、決まった大きさから選ばず、置いてある大きさに合わせて作る。
        return WidgetViews.exact(context, options, (width, height) -> month(content, width, height));
    }

    private static RemoteViews month(Content content, int width, int height) {
        Context context = content.context;
        RemoteViews views = content.views(R.layout.widget_month);
        // 幅が狭いときは、印と、今年なら年を省く (「2026…」と切れて月が読めなくなるため)。
        boolean narrow = width < NARROW_DP;
        boolean monthOnly = narrow && content.month.year == WidgetDates.ymd(content.today)[0];
        views.setViewVisibility(R.id.widget_mark, narrow ? View.GONE : View.VISIBLE);
        views.setTextViewText(
            R.id.widget_title,
            monthOnly ? content.month.month + "月" : WidgetDates.monthTitle(content.month.first)
        );
        views.setOnClickPendingIntent(
            android.R.id.background,
            WidgetViews.activity(context, WidgetViews.REQUEST_CALENDAR, open(context, "month", content.month.first))
        );
        views.setOnClickPendingIntent(R.id.widget_previous, show(content, content.month.previous().id()));
        views.setOnClickPendingIntent(R.id.widget_next, show(content, content.month.following().id()));
        views.setViewVisibility(R.id.widget_to_today, content.month.contains(content.today) ? View.GONE : View.VISIBLE);
        views.setOnClickPendingIntent(R.id.widget_to_today, show(content, WidgetMonth.of(content.today).id()));
        views.setOnClickPendingIntent(
            R.id.widget_action,
            WidgetViews.activity(
                context,
                WidgetViews.REQUEST_CALENDAR,
                WidgetViews.openUrl(context, Intent.ACTION_VIEW, Uri.parse(context.getString(R.string.custom_url_scheme) + "://calendar/new"))
            )
        );

        // 取得を待つ間や失敗したときも、日付は出しておく。ログインとサーバーの更新が要るときは文だけにする。
        boolean blocked = content.message != null && !WidgetViews.mayLoad(context, key(content.month));
        views.setViewVisibility(R.id.widget_month, blocked ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_navigation, blocked ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_message, blocked ? View.VISIBLE : View.GONE);
        if (blocked) {
            views.setViewVisibility(R.id.widget_status, View.GONE);
            views.setTextViewText(R.id.widget_message, content.message);
            return views;
        }
        boolean status = WidgetViews.setStatus(context, views, key(content.month), content.dates, content.hasData, content.now);
        if (content.message != null) {
            status = true;
            views.setViewVisibility(R.id.widget_status, View.VISIBLE);
            views.setTextViewText(R.id.widget_status, content.message);
        }
        setWeeks(content, views, height - CHROME_DP - (status ? STATUS_DP : 0));
        return views;
    }

    private static void setWeeks(Content content, RemoteViews views, int availableDp) {
        WidgetMonth month = content.month;
        int lanes = Math.min(MAX_LANES, (availableDp / month.weeks - DATE_DP) / LANE_DP);
        views.removeAllViews(R.id.widget_month);
        views.addView(R.id.widget_month, AgendaWidget.weekdayNames(content.context, month.start));
        for (long sunday = month.start; sunday < month.end(); sunday += 7) {
            RemoteViews week = content.views(R.layout.widget_month_week);
            week.addView(
                R.id.widget_rows,
                AgendaWidget.dates(content.context, sunday, month, content.today, content.daysOff)
            );
            // 1 段では「+n」しか出せない日が多いので、点にする。
            if (lanes < 2) week.addView(R.id.widget_rows, dots(content, sunday));
            else addLanes(content, week, sunday, lanes);
            for (int index = 0; index < 7; index++) setDay(content, week, DAY_IDS[index], sunday + index);
            views.addView(R.id.widget_month, week);
        }
    }

    /** 日の枠。押すとその日を開く。帯と日付は飾りとして扱い、読み上げはここにまとめる。 */
    private static void setDay(Content content, RemoteViews week, int id, long day) {
        week.setOnClickPendingIntent(
            id,
            WidgetViews.activity(content.context, WidgetViews.REQUEST_CALENDAR, open(content.context, "day", day))
        );
        StringBuilder label = new StringBuilder(content.dates.dayLabel(day, content.today));
        for (WidgetAgenda.Event event : WidgetMonth.eventsOn(content.events, day)) {
            label.append("、").append(title(content, event));
        }
        week.setContentDescription(id, label);
    }

    private static void addLanes(Content content, RemoteViews week, long sunday, int max) {
        WidgetMonth.Week placed = WidgetMonth.week(content.events, sunday, max);
        for (int index = 0; index < placed.lanes.size(); index++) {
            RemoteViews lane = content.views(R.layout.widget_month_lane);
            int day = 0;
            for (WidgetMonth.Segment segment : placed.lanes.get(index)) {
                day = addSpace(content, lane, placed, index == max - 1, day, segment.day);
                lane.addView(R.id.widget_lane, segment(content, segment, sunday));
                day += segment.span;
            }
            addSpace(content, lane, placed, index == max - 1, day, 7);
            week.addView(R.id.widget_rows, lane);
        }
    }

    /** from から to の手前まで空ける。最後の段では、入りきらない日に「+n」を出す。to を返す。 */
    private static int addSpace(Content content, RemoteViews lane, WidgetMonth.Week week, boolean last, int from, int to) {
        int day = from;
        while (day < to) {
            int until = day + 1;
            boolean more = last && week.hidden[day] > 0;
            while (!more && until < to && !(last && week.hidden[until] > 0)) until++;
            RemoteViews space = content.views(SPAN_LAYOUTS[until - day - 1]);
            if (more) {
                space.setTextViewText(R.id.widget_event_title, "+" + week.hidden[day]);
                WidgetViews.setTextColor(content.context, space, R.id.widget_event_title, R.color.widget_muted);
            }
            lane.addView(R.id.widget_lane, space);
            day = until;
        }
        return to;
    }

    private static RemoteViews segment(Content content, WidgetMonth.Segment segment, long sunday) {
        WidgetAgenda.Event event = segment.event;
        RemoteViews views = content.views(SPAN_LAYOUTS[segment.span - 1]);
        boolean bar = WidgetMonth.isBar(event);
        boolean outside =
            !content.month.contains(sunday + segment.day) &&
            !content.month.contains(sunday + segment.day + segment.span - 1);
        int shape;
        if (segment.fromBefore) shape = segment.toAfter ? R.drawable.widget_chip_middle : R.drawable.widget_chip_end;
        else shape = segment.toAfter ? R.drawable.widget_chip_start : R.drawable.widget_chip;
        views.setImageViewResource(R.id.widget_bar, shape);
        views.setInt(R.id.widget_bar, "setColorFilter", event.color);
        int alpha = bar ? 255 : TIMED_ALPHA;
        if (outside) alpha = bar ? OUTSIDE_ALPHA : OUTSIDE_TIMED_ALPHA;
        views.setInt(R.id.widget_bar, "setImageAlpha", alpha);
        views.setViewVisibility(R.id.widget_bar, View.VISIBLE);
        views.setTextViewText(R.id.widget_event_title, title(content, event));
        if (bar) {
            views.setTextColor(R.id.widget_event_title, textOn(event.color));
        } else {
            views.setViewVisibility(R.id.widget_dot, View.VISIBLE);
            views.setInt(R.id.widget_dot, "setColorFilter", event.color);
            if (outside) {
                views.setInt(R.id.widget_dot, "setImageAlpha", OUTSIDE_ALPHA);
                WidgetViews.setTextColor(content.context, views, R.id.widget_event_title, R.color.widget_muted);
            }
        }
        return views;
    }

    /** 日付の下に、予定の色の点を並べる。 */
    private static RemoteViews dots(Content content, long sunday) {
        RemoteViews row = content.views(R.layout.widget_month_dots);
        for (int index = 0; index < 7; index++) {
            List<WidgetAgenda.Event> events = WidgetMonth.eventsOn(content.events, sunday + index);
            if (events.isEmpty()) continue;
            SpannableStringBuilder text = new SpannableStringBuilder();
            for (WidgetAgenda.Event event : events.subList(0, Math.min(MAX_DOTS, events.size()))) {
                int at = text.length();
                int color = content.month.contains(sunday + index)
                    ? event.color
                    : (event.color & 0x00FFFFFF) | (OUTSIDE_ALPHA << 24);
                text.append("●").setSpan(new ForegroundColorSpan(color), at, at + 1, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
            }
            row.setTextViewText(AgendaWidget.WEEKDAY_IDS[index], text);
        }
        return row;
    }

    private static String title(Content content, WidgetAgenda.Event event) {
        return event.title.isEmpty()
            ? content.context.getString(R.string.widget_no_title)
            : event.title.replaceAll("\\s+", " ");
    }

    /** 塗りつぶした帯の文字色 (画面の allDayTextColor と同じ。白では読めないほど明るい色だけ黒に近い色)。 */
    static int textOn(int color) {
        double luminance =
            0.2126 * linear((color >> 16) & 0xFF) + 0.7152 * linear((color >> 8) & 0xFF) + 0.0722 * linear(color & 0xFF);
        return 1.05 / (luminance + 0.05) < 2 ? 0xFF1C1917 : 0xFFFFFFFF;
    }

    private static double linear(int channel) {
        double value = channel / 255.0;
        return value <= 0.03928 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
    }

    /** カレンダーの画面を、その日の表示で開く (apps/web の lib/native/reminders.ts が読む URL)。 */
    private static Intent open(Context context, String view, long day) {
        String scheme = context.getString(R.string.custom_url_scheme);
        Uri url = Uri.parse(scheme + "://calendar/" + view + "/" + WidgetDates.isoDay(day));
        return WidgetViews.openUrl(context, Intent.ACTION_VIEW, url);
    }

    /** このウィジェットに出す月を変える。 */
    private static PendingIntent show(Content content, String month) {
        // PendingIntent は extras の違いを区別しないので、中身は URL に入れる。
        Uri target = Uri.parse("orbit-widget://month/" + content.id + "/" + month);
        Intent intent = new Intent(content.context, WidgetActionReceiver.class)
            .setAction(Widgets.ACTION_SHOW_MONTH)
            .setData(target)
            .addFlags(Intent.FLAG_RECEIVER_FOREGROUND);
        return PendingIntent.getBroadcast(
            content.context,
            0,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }
}
