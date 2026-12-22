package jp.lunaproject.orbit.mail;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** 予定のウィジェットの行の作り方。 */
public class WidgetAgendaTest {

    private final WidgetDates dates = new WidgetDates(TimeZone.getTimeZone("Asia/Tokyo"), null);
    private final long today = WidgetDates.parseDay("2026-12-22");

    private static JSONObject event(String title) throws Exception {
        return new JSONObject()
            .put("eventId", title)
            .put("recurrenceId", JSONObject.NULL)
            .put("calendarId", "c1")
            .put("title", title)
            .put("location", "")
            .put("color", "#5B5BF0")
            .put("visible", true)
            .put("merged", JSONObject.NULL);
    }

    private static JSONObject timed(String title, String start, String end) throws Exception {
        return event(title).put("allDay", false).put("startAt", start).put("endAt", end);
    }

    private static JSONObject allDay(String title, String start, String end) throws Exception {
        return event(title).put("allDay", true).put("startDate", start).put("endDate", end);
    }

    private List<WidgetAgenda.Event> parse(JSONObject calendars, JSONObject... events) throws Exception {
        return WidgetAgenda.parse(new JSONObject().put("events", new JSONArray(Arrays.asList(events))), calendars, dates);
    }

    private List<String> rows(List<WidgetAgenda.Event> events, long day, String now) throws Exception {
        List<String> result = new ArrayList<>();
        for (WidgetAgenda.Row row : WidgetAgenda.rowsOn(events, day, WidgetAgenda.parseTime(now), dates, "(タイトルなし)")) {
            result.add(row.title + " | " + row.detail());
        }
        return result;
    }

    @Test
    public void 終日を先にして時刻の順に並べ終わった予定は除く() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            new JSONObject(),
            timed("後", "2026-12-22T04:30:00.000Z", "2026-12-22T05:30:00.000Z").put("location", "会議室\nA"),
            timed("", "2026-12-22T01:00:00.000Z", "2026-12-22T02:00:00.000Z"),
            allDay("終日の予定", "2026-12-22", "2026-12-23"),
            timed("終わった", "2026-12-21T23:00:00.000Z", "2026-12-22T00:00:00.000Z")
        );
        assertEquals(
            Arrays.asList("終日の予定 | 終日", "(タイトルなし) | 10:00〜11:00", "後 | 13:30〜14:30 ・ 会議室 A"),
            rows(events, today, "2026-12-22T00:00:00.000Z")
        );
    }

    @Test
    public void 日をまたぐ予定は何日目かを付ける() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            new JSONObject(),
            timed("出張", "2026-12-22T01:00:00.000Z", "2026-12-24T08:00:00.000Z"),
            timed("夜まで", "2026-12-22T10:00:00.000Z", "2026-12-22T15:00:00.000Z")
        );
        String now = "2026-12-21T00:00:00.000Z";
        // 0 時ちょうどに終わる予定は、次の日には出さない。
        assertEquals(Arrays.asList("出張 (1/3 日目) | 10:00〜", "夜まで | 19:00〜0:00"), rows(events, today, now));
        assertEquals(Arrays.asList("出張 (2/3 日目) | 終日"), rows(events, today + 1, now));
        assertEquals(Arrays.asList("出張 (3/3 日目) | 〜17:00"), rows(events, today + 2, now));
        assertTrue(rows(events, today + 3, now).isEmpty());
    }

    @Test
    public void 表示と色は画面が伝えた値を優先し同じ祝日は1つにする() throws Exception {
        JSONObject calendars = new JSONObject()
            .put("c1", new JSONObject().put("visible", true).put("color", "#112233"))
            .put("hidden", new JSONObject().put("visible", false).put("color", "#112233"))
            .put("shown", new JSONObject().put("visible", true).put("color", "壊れた色"));
        List<WidgetAgenda.Event> events = parse(
            calendars,
            allDay("誕 生日", "2026-12-22", "2026-12-23").put("merged", "birthdays"),
            allDay("誕生日", "2026-12-22", "2026-12-23").put("merged", "birthdays"),
            allDay("隠した", "2026-12-22", "2026-12-23").put("calendarId", "hidden"),
            allDay("出した", "2026-12-22", "2026-12-23").put("calendarId", "shown").put("visible", false),
            allDay("サーバーで非表示", "2026-12-22", "2026-12-23").put("calendarId", "other").put("visible", false),
            event("壊れた予定").put("allDay", false).put("startAt", "いつか")
        );
        assertEquals(2, events.size());
        assertEquals("誕 生日", events.get(0).title);
        assertEquals(0xFF112233, events.get(0).color);
        assertEquals("出した", events.get(1).title);
        assertEquals(0xFF888888, events.get(1).color);
    }

    @Test
    public void 次に表示が変わるのは予定の終わりか日の変わり目() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            new JSONObject(),
            timed("朝", "2026-12-22T01:00:00.000Z", "2026-12-22T02:00:00.000Z"),
            allDay("終日", "2026-12-22", "2026-12-24")
        );
        long now = WidgetAgenda.parseTime("2026-12-22T00:00:00.000Z");
        long noon = WidgetAgenda.parseTime("2026-12-22T03:00:00.000Z");
        assertEquals(WidgetAgenda.parseTime("2026-12-22T02:00:00.000Z"), WidgetAgenda.nextChange(events, now, dates));
        assertEquals(WidgetAgenda.parseTime("2026-12-22T15:00:00.000Z"), WidgetAgenda.nextChange(events, noon, dates));
    }
}
