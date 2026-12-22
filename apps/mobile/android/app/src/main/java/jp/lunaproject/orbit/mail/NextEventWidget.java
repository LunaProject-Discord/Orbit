package jp.lunaproject.orbit.mail;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.SizeF;
import android.view.View;
import android.widget.RemoteViews;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONObject;

/**
 * 「次の予定」のウィジェット。次の 1 件だけを、開始までの時間と一緒に出す。
 * ボタンで会議のリンクや地図を、ほかの所を押すと予定を開く。高さ 1 マスなら横 1 列にする。
 */
public class NextEventWidget extends AppWidgetProvider {

    private static final SizeF STRIP_NARROW = new SizeF(110, 48);
    private static final SizeF STRIP = new SizeF(210, 48);
    private static final SizeF SQUARE = new SizeF(110, 110);
    private static final SizeF SQUARE_TALL = new SizeF(130, 150);
    private static final SizeF WIDE = new SizeF(210, 110);
    private static final SizeF WIDE_TALL = new SizeF(210, 150);

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        Widgets.refresh(context, WidgetKind.NEXT_EVENT, goAsync());
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        Widgets.render(context);
    }

    /** ボタンで開く先。 */
    private static final class Action {

        final int request;
        final int label;
        /** 幅が狭いときの短い文字。 */
        final int shortLabel;
        final int icon;
        final Uri url;

        Action(int request, int label, int shortLabel, int icon, Uri url) {
            this.request = request;
            this.label = label;
            this.shortLabel = shortLabel;
            this.icon = icon;
            this.url = url;
        }
    }

    /** 描くのに使う内容。大きさごとに同じものを使う。 */
    private static final class Content {

        final Context context;
        final long now;
        final WidgetDates dates;
        /** 予定の代わりに出す文 (予定を出せるなら null)。 */
        final String message;
        final WidgetAgenda.Event event;
        final List<Action> actions = new ArrayList<>();

        Content(Context context, long now) {
            this.context = context;
            this.now = now;
            JSONObject data = WidgetStore.data(context, WidgetKind.NEXT_EVENT);
            String problem = WidgetViews.message(context, WidgetKind.NEXT_EVENT, data);
            JSONObject shown = problem == null ? data : null;
            this.dates = new WidgetDates(TimeZone.getDefault(), shown == null ? null : shown.optJSONObject("dateFormat"));
            this.event = shown == null
                ? null
                : WidgetNextEvent.pick(WidgetAgenda.parse(shown, WidgetStore.calendars(context), dates), now);
            this.message = problem == null && event == null ? context.getString(R.string.widget_no_events) : problem;
            if (event != null) addActions();
        }

        private void addActions() {
            String meeting = WidgetNextEvent.meetingUrl(event);
            String link = WidgetNextEvent.locationUrl(event);
            String place = WidgetNextEvent.mapQuery(event);
            if (meeting != null) {
                actions.add(
                    new Action(
                        WidgetViews.REQUEST_NEXT_LINK,
                        R.string.widget_join,
                        R.string.widget_join_short,
                        R.drawable.widget_video,
                        Uri.parse(meeting)
                    )
                );
            } else if (link != null) {
                actions.add(
                    new Action(
                        WidgetViews.REQUEST_NEXT_LINK,
                        R.string.widget_open_link,
                        R.string.widget_open_link_short,
                        R.drawable.widget_link,
                        Uri.parse(link)
                    )
                );
            }
            if (place != null) {
                // 画面の地図と同じく Google マップで開く (アプリが無ければブラウザーで開く)。
                Uri map = Uri.parse("https://www.google.com/maps/search/")
                    .buildUpon()
                    .appendQueryParameter("api", "1")
                    .appendQueryParameter("query", place)
                    .build();
                actions.add(
                    new Action(
                        WidgetViews.REQUEST_NEXT_MAP,
                        R.string.widget_open_map,
                        R.string.widget_open_map,
                        R.drawable.widget_map_pin,
                        map
                    )
                );
            }
        }
    }

    static RemoteViews build(Context context, Bundle options, long now) {
        Content content = new Content(context, now);
        Map<SizeF, WidgetViews.Layout> sizes = new LinkedHashMap<>();
        sizes.put(STRIP_NARROW, (height) -> strip(content, false));
        sizes.put(STRIP, (height) -> strip(content, true));
        sizes.put(SQUARE, (height) -> card(content, false, false));
        sizes.put(SQUARE_TALL, (height) -> card(content, false, true));
        sizes.put(WIDE, (height) -> card(content, true, false));
        sizes.put(WIDE_TALL, (height) -> card(content, true, true));
        return WidgetViews.responsive(context, options, sizes);
    }

    /** 高さ 1 マス。幅が足りなければ、残り時間とボタンを省く。 */
    private static RemoteViews strip(Content content, boolean wide) {
        RemoteViews views = new RemoteViews(content.context.getPackageName(), R.layout.widget_next_strip);
        if (!setEvent(content, views)) return views;
        views.setTextViewText(R.id.widget_event_detail, detail(content, !wide));
        views.setViewVisibility(R.id.widget_when_area, wide ? View.VISIBLE : View.GONE);
        boolean action = wide && !content.actions.isEmpty();
        views.setViewVisibility(R.id.widget_action, action ? View.VISIBLE : View.GONE);
        if (action) {
            Action first = content.actions.get(0);
            views.setImageViewResource(R.id.widget_action, first.icon);
            views.setContentDescription(R.id.widget_action, content.context.getString(first.label));
            setClick(content.context, views, R.id.widget_action, first);
        }
        return views;
    }

    private static RemoteViews card(Content content, boolean wide, boolean tall) {
        RemoteViews views = new RemoteViews(content.context.getPackageName(), R.layout.widget_next);
        if (!setEvent(content, views)) return views;
        // いちばん小さいときは印を省き、残り時間に幅を使う。
        if (!wide && !tall) {
            views.setViewVisibility(R.id.widget_mark, View.GONE);
            views.setViewPadding(R.id.widget_when_area, 0, 0, 0, 0);
        }
        views.setInt(R.id.widget_event_title, "setMaxLines", tall ? 2 : 1);
        String place = WidgetNextEvent.place(content.event);
        // 高さが足りないときは、場所を時刻と同じ行に入れる。
        String time = detail(content, false);
        views.setTextViewText(R.id.widget_event_detail, tall || place.isEmpty() ? time : time + " ・ " + place);
        views.setViewVisibility(R.id.widget_event_place, tall && !place.isEmpty() ? View.VISIBLE : View.GONE);
        views.setTextViewText(R.id.widget_event_place, place);
        int shown = Math.min(content.actions.size(), wide ? 2 : 1);
        views.setViewVisibility(R.id.widget_actions, shown > 0 ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_action_2, shown > 1 ? View.VISIBLE : View.GONE);
        if (shown > 0) {
            setButton(content, views, 0, wide, R.id.widget_action, R.id.widget_action_icon, R.id.widget_action_label);
        }
        if (shown > 1) {
            setButton(content, views, 1, wide, R.id.widget_action_2, R.id.widget_action_icon_2, R.id.widget_action_label_2);
        }
        WidgetViews.setStatus(content.context, views, WidgetKind.NEXT_EVENT, content.dates, tall, content.now);
        return views;
    }

    /** 両方のレイアウトで共通の部分。予定を出せず、代わりの文を出したときは false。 */
    private static boolean setEvent(Content content, RemoteViews views) {
        Context context = content.context;
        WidgetAgenda.Event event = content.event;
        Uri url = CalendarNotifications.eventUri(
            context,
            event == null ? null : event.eventId,
            event == null ? null : event.recurrenceId
        );
        views.setOnClickPendingIntent(
            android.R.id.background,
            WidgetViews.activity(
                context,
                event == null ? WidgetViews.REQUEST_CALENDAR : WidgetViews.REQUEST_EVENT_ROW,
                WidgetViews.openUrl(context, Intent.ACTION_VIEW, url)
            )
        );
        views.setViewVisibility(R.id.widget_content, event == null ? View.GONE : View.VISIBLE);
        views.setViewVisibility(R.id.widget_message, event == null ? View.VISIBLE : View.GONE);
        if (event == null) {
            views.setTextViewText(R.id.widget_message, content.message);
            return false;
        }
        views.setInt(R.id.widget_bar, "setColorFilter", event.color);
        views.setTextViewText(
            R.id.widget_event_title,
            event.title.isEmpty() ? context.getString(R.string.widget_no_title) : event.title
        );
        boolean countsDown = WidgetNextEvent.countsDown(event, content.now);
        views.setViewVisibility(R.id.widget_countdown, countsDown ? View.VISIBLE : View.GONE);
        views.setViewVisibility(R.id.widget_when, countsDown ? View.GONE : View.VISIBLE);
        if (countsDown) {
            // 残り時間は端末が 1 秒ごとに書き換えるので、描き直さなくてよい。
            views.setChronometerCountDown(R.id.widget_countdown, true);
            views.setChronometer(
                R.id.widget_countdown,
                SystemClock.elapsedRealtime() + event.start - content.now,
                context.getString(R.string.widget_countdown),
                true
            );
        } else {
            views.setTextViewText(R.id.widget_when, when(content));
        }
        return true;
    }

    /** 残り時間の代わりの文字。「進行中」「約 3 時間後」「明日」。 */
    private static String when(Content content) {
        WidgetAgenda.Event event = content.event;
        long today = content.dates.dayOf(content.now);
        if (event.start <= content.now) {
            return event.allDay ? content.dates.dayLabel(today, today) : content.context.getString(R.string.widget_ongoing);
        }
        int hours = WidgetNextEvent.hoursUntil(event, content.now, content.dates);
        return hours > 0
            ? content.context.getString(R.string.widget_hours_later, hours)
            : content.dates.dayLabel(event.firstDay, today);
    }

    /** 日時の行。上に日付を出しているときは、日付を繰り返さない (alone なら、上が無いので日付も入れる)。 */
    private static String detail(Content content, boolean alone) {
        WidgetAgenda.Event event = content.event;
        long today = content.dates.dayOf(content.now);
        boolean dated = event.start > content.now
            && !WidgetNextEvent.countsDown(event, content.now)
            && WidgetNextEvent.hoursUntil(event, content.now, content.dates) == 0;
        String time = WidgetNextEvent.time(event, content.now, content.dates, alone || !dated);
        boolean addDay = alone && event.allDay && event.firstDay > today;
        return addDay ? content.dates.dayLabel(event.firstDay, today) + " " + time : time;
    }

    private static void setButton(Content content, RemoteViews views, int index, boolean wide, int button, int icon, int label) {
        Action action = content.actions.get(index);
        views.setImageViewResource(icon, action.icon);
        views.setTextViewText(label, content.context.getString(wide ? action.label : action.shortLabel));
        views.setContentDescription(button, content.context.getString(action.label));
        setClick(content.context, views, button, action);
    }

    private static void setClick(Context context, RemoteViews views, int id, Action action) {
        Intent intent = new Intent(Intent.ACTION_VIEW, action.url).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        views.setOnClickPendingIntent(id, WidgetViews.activity(context, action.request, intent));
    }
}
