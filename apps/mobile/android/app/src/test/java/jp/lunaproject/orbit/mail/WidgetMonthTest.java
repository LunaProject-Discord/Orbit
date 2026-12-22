package jp.lunaproject.orbit.mail;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** 月のカレンダーのウィジェットの並べ方。 */
public class WidgetMonthTest {

    private final WidgetDates dates = new WidgetDates(TimeZone.getTimeZone("Asia/Tokyo"), null);
    private final long sunday = WidgetDates.parseDay("2026-12-20");

    private static JSONObject event(String title) throws Exception {
        return new JSONObject().put("eventId", title).put("calendarId", "c1").put("title", title).put("color", "#5B5BF0");
    }

    /** 日本時間の時刻 (UTC で渡す)。 */
    private static JSONObject timed(String title, String start, String end) throws Exception {
        return event(title).put("allDay", false).put("startAt", start).put("endAt", end);
    }

    private static JSONObject allDay(String title, String start, String end) throws Exception {
        return event(title).put("allDay", true).put("startDate", start).put("endDate", end);
    }

    private List<WidgetAgenda.Event> parse(JSONObject... events) throws Exception {
        return WidgetAgenda.parse(new JSONObject().put("events", new JSONArray(Arrays.asList(events))), new JSONObject(), dates);
    }

    /** 段ごとの「題名 日+長さ」。前後の週へ続く側に < > を付ける。 */
    private static List<String> lanes(WidgetMonth.Week week) {
        List<String> result = new ArrayList<>();
        for (List<WidgetMonth.Segment> lane : week.lanes) {
            StringBuilder text = new StringBuilder();
            for (WidgetMonth.Segment item : lane) {
                if (text.length() > 0) text.append(", ");
                text.append(item.fromBefore ? "<" : "").append(item.event.title).append(item.toAfter ? ">" : "");
                text.append(" ").append(item.day).append("+").append(item.span);
            }
            result.add(text.toString());
        }
        return result;
    }

    @Test
    public void 月の週の数と前後の月() {
        WidgetMonth month = WidgetMonth.of(WidgetDates.parseDay("2026-12-22"));
        assertEquals("2026-12", month.id());
        assertEquals("2026-11-29", WidgetDates.isoDay(month.start));
        assertEquals("2027-01-03", WidgetDates.isoDay(month.end()));
        assertEquals("2027-01", month.following().id());
        assertEquals(6, month.following().weeks);
        assertEquals("2026-11", month.previous().id());
        assertEquals(4, new WidgetMonth(2026, 2).weeks);
        assertEquals("2026-12", WidgetMonth.parse("2026-12").id());
        assertNull(WidgetMonth.parse("2026-13"));
        assertNull(WidgetMonth.parse(null));
    }

    @Test
    public void 帯を上の段に置き1日の予定を空いた段に詰める() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            timed("朝", "2026-12-22T00:00:00.000Z", "2026-12-22T01:00:00.000Z"),
            timed("昼", "2026-12-21T03:00:00.000Z", "2026-12-21T04:00:00.000Z"),
            allDay("前から", "2026-12-18", "2026-12-22"),
            allDay("次へ", "2026-12-25", "2026-12-29"),
            timed("一日以上", "2026-12-22T01:00:00.000Z", "2026-12-23T01:00:00.000Z")
        );
        WidgetMonth.Week week = WidgetMonth.week(events, sunday, 4);
        assertEquals(Arrays.asList("<前から 0+2, 一日以上 2+2, 次へ> 5+2", "昼 1+1, 朝 2+1"), lanes(week));
        assertArrayEquals(new int[7], week.hidden);
    }

    @Test
    public void 日をまたぐ短い予定は始まる日だけに出す() throws Exception {
        List<WidgetAgenda.Event> events = parse(timed("送別会", "2026-12-22T14:00:00.000Z", "2026-12-22T17:00:00.000Z"));
        assertEquals(Arrays.asList("送別会 2+1"), lanes(WidgetMonth.week(events, sunday, 3)));
        assertEquals(1, WidgetMonth.eventsOn(events, sunday + 2).size());
        assertTrue(WidgetMonth.eventsOn(events, sunday + 3).isEmpty());
    }

    @Test
    public void 入りきらない日だけ最後の段を空けて数を出す() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            allDay("帯1", "2026-12-20", "2026-12-23"),
            allDay("帯2", "2026-12-20", "2026-12-23"),
            timed("a", "2026-12-21T01:00:00.000Z", "2026-12-21T02:00:00.000Z"),
            timed("b", "2026-12-21T02:00:00.000Z", "2026-12-21T03:00:00.000Z")
        );
        WidgetMonth.Week week = WidgetMonth.week(events, sunday, 2);
        // 月曜は 4 件あるので 1 件だけ出し、帯 2 は月曜で切れる。
        assertEquals(Arrays.asList("帯1 0+3", "帯2 0+1, 帯2 2+1"), lanes(week));
        assertArrayEquals(new int[] { 0, 3, 0, 0, 0, 0, 0 }, week.hidden);
        assertEquals(Collections.emptyList(), lanes(WidgetMonth.week(events, sunday, 0)));
    }

    @Test
    public void 休日の色にするのは印の付いた祝日だけ() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            allDay("元日", "2027-01-01", "2027-01-02").put("merged", "holidays").put("dayOff", false),
            // 同じ祝日を 1 つにまとめても、休日の印は残す。
            allDay("元日", "2027-01-01", "2027-01-02").put("merged", "holidays").put("dayOff", true),
            allDay("大晦日", "2026-12-31", "2027-01-01").put("merged", "holidays").put("dayOff", false)
        );
        assertEquals(2, events.size());
        assertEquals(Collections.singleton(WidgetDates.parseDay("2027-01-01")), WidgetMonth.daysOff(events));
    }

    @Test
    public void 明るい色の帯だけ黒に近い文字にする() {
        assertEquals(0xFFFFFFFF, MonthWidget.textOn(0xFF5B5BF0));
        assertEquals(0xFF1C1917, MonthWidget.textOn(0xFFFDE047));
        assertFalse(MonthWidget.textOn(0xFFF9603A) == 0xFF1C1917);
    }
}
