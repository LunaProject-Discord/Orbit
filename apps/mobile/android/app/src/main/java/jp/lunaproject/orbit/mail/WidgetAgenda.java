package jp.lunaproject.orbit.mail;

import java.text.ParseException;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * 予定のウィジェットに並べる予定。サーバーの応答 (GET /v1/widgets/agenda) を読み、日ごとの行にする。
 * 日の分け方と時刻の書き方は、画面の予定一覧 (apps/web の agenda.tsx の agendaDays) と同じ。
 */
final class WidgetAgenda {

    /** 1 件の予定 (繰り返しの予定は 1 回分)。 */
    static final class Event {

        final String eventId;
        final String recurrenceId;
        final String title;
        final String location;
        /** オンライン会議の URL。無ければ null。 */
        final String conferenceUrl;
        /** 誕生日・祝日か。 */
        final boolean merged;
        final int color;
        final boolean allDay;
        final long start;
        final long end;
        final long firstDay;
        final long lastDay;
        /** その日を休日の色にする祝日か (月のカレンダーの応答だけに付く)。 */
        boolean dayOff;

        private Event(JSONObject json, int color, WidgetDates dates) throws JSONException, ParseException {
            this.eventId = json.getString("eventId");
            this.recurrenceId = CalendarNotifications.optString(json, "recurrenceId");
            this.title = json.optString("title", "");
            this.location = json.optString("location", "");
            this.conferenceUrl = CalendarNotifications.optString(json, "conferenceUrl");
            this.merged = CalendarNotifications.optString(json, "merged") != null;
            this.color = color;
            this.allDay = json.optBoolean("allDay");
            this.dayOff = json.optBoolean("dayOff");
            if (allDay) {
                // endDate は、最後の日の翌日。
                this.firstDay = WidgetDates.parseDay(json.getString("startDate"));
                this.lastDay = Math.max(firstDay, WidgetDates.parseDay(json.getString("endDate")) - 1);
                this.start = dates.startOf(firstDay);
                this.end = dates.startOf(lastDay + 1);
            } else {
                this.start = parseTime(json.getString("startAt"));
                String endAt = CalendarNotifications.optString(json, "endAt");
                this.end = endAt == null ? start : Math.max(start, parseTime(endAt));
                this.firstDay = dates.dayOf(start);
                // 0 時ちょうどに終わる予定は、前の日までとして扱う。
                this.lastDay = end > start ? dates.dayOf(end - 1) : firstDay;
            }
        }

        /** 終わった予定か (終日の予定は、その日の間は終わらない)。 */
        boolean ended(long now) {
            return end > start ? end <= now : start < now;
        }
    }

    /** ある日の 1 行。 */
    static final class Row {

        final Event event;
        final String time;
        final String title;

        Row(Event event, String time, String title) {
            this.event = event;
            this.time = time;
            this.title = title;
        }

        /** 時刻の行。「10:00〜11:00 ・ オンライン」。 */
        String detail() {
            return event.location.isEmpty() ? time : time + " ・ " + event.location.replaceAll("\\s+", " ");
        }
    }

    static final String ALL_DAY = "終日";

    private WidgetAgenda() {}

    /**
     * 出す予定を読む。calendars は画面が伝えたカレンダーごとの表示と色 (WidgetStore.calendars。
     * ID → { visible, color })。伝わっていないカレンダーは、サーバーの値に従う。
     */
    static List<Event> parse(JSONObject response, JSONObject calendars, WidgetDates dates) {
        JSONArray list = response.optJSONArray("events");
        if (list == null) return Collections.emptyList();
        List<Event> events = new ArrayList<>();
        Map<String, Event> merged = new HashMap<>();
        for (int index = 0; index < list.length(); index++) {
            JSONObject json = list.optJSONObject(index);
            if (json == null) continue;
            JSONObject local = calendars.optJSONObject(json.optString("calendarId"));
            boolean visible = json.optBoolean("visible", true);
            String color = json.optString("color");
            if (local != null) {
                visible = local.optBoolean("visible", visible);
                color = local.optString("color", color);
            }
            if (!visible) continue;
            try {
                Event event = new Event(json, parseColor(color), dates);
                // 複数のサービスにある同じ誕生日・祝日は 1 つにする (画面の dedupeMerged と同じ)。
                String kind = CalendarNotifications.optString(json, "merged");
                if (kind != null) {
                    String same = kind + "\n" + event.firstDay + "\n" + event.title.replaceAll("\\s+", "");
                    Event first = merged.get(same);
                    if (first != null) {
                        first.dayOff |= event.dayOff;
                        continue;
                    }
                    merged.put(same, event);
                }
                events.add(event);
            } catch (JSONException | ParseException | IllegalArgumentException error) {
                // 読めない予定は出さない (ほかの予定は出す)。
            }
        }
        return events;
    }

    /** その日の行 (終日が先、あとは始まる順)。終わった予定は除く。 */
    static List<Row> rowsOn(List<Event> events, long day, long now, WidgetDates dates, String untitled) {
        List<Row> rows = new ArrayList<>();
        for (Event event : events) {
            if (event.firstDay > day || event.lastDay < day || event.ended(now)) continue;
            long total = event.lastDay - event.firstDay + 1;
            long nth = day - event.firstDay + 1;
            String time;
            if (event.allDay) time = ALL_DAY;
            else if (total == 1) time = dates.time(event.start) + "〜" + dates.time(event.end);
            else if (nth == 1) time = dates.time(event.start) + "〜";
            else if (nth == total) time = "〜" + dates.time(event.end);
            else time = ALL_DAY;
            String title = event.title.isEmpty() ? untitled : event.title;
            rows.add(new Row(event, time, total > 1 ? title + " (" + nth + "/" + total + " 日目)" : title));
        }
        Collections.sort(rows, (a, b) -> {
            boolean allDayA = ALL_DAY.equals(a.time);
            boolean allDayB = ALL_DAY.equals(b.time);
            if (allDayA != allDayB) return allDayA ? -1 : 1;
            return Long.compare(a.event.start, b.event.start);
        });
        return rows;
    }

    /** 次に表示が変わる時刻。今日の予定が終わるときか、日が変わるとき。 */
    static long nextChange(List<Event> events, long now, WidgetDates dates) {
        long next = dates.startOf(dates.dayOf(now) + 1);
        for (Event event : events) {
            if (!event.ended(now) && event.end > now && event.end < next) next = event.end;
        }
        return next;
    }

    static long parseTime(String value) throws ParseException {
        SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.ROOT);
        format.setTimeZone(TimeZone.getTimeZone("UTC"));
        return format.parse(value).getTime();
    }

    private static int parseColor(String value) {
        // サーバーと画面は "#RRGGBB" で渡す。読めなければ灰色。
        if (!value.matches("#[0-9a-fA-F]{6}")) return 0xFF888888;
        return 0xFF000000 | Integer.parseInt(value.substring(1), 16);
    }
}
