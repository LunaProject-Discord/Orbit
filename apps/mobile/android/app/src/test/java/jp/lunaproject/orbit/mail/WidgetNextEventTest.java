package jp.lunaproject.orbit.mail;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.List;
import java.util.TimeZone;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

/** 「次の予定」のウィジェットの選び方と文字。日時は東京。 */
public class WidgetNextEventTest {

    private final WidgetDates dates = new WidgetDates(TimeZone.getTimeZone("Asia/Tokyo"), null);

    /** 東京の「2026-12-22 10:00」の時刻。 */
    private long at(String value) {
        String[] parts = value.split("[ :]");
        long day = dates.startOf(WidgetDates.parseDay(parts[0]));
        return day + Integer.parseInt(parts[1]) * WidgetNextEvent.HOUR_MS + Integer.parseInt(parts[2]) * WidgetNextEvent.MINUTE_MS;
    }

    private static String iso(long time) {
        return WidgetDates.format(time, "yyyy-MM-dd'T'HH:mm:ss'.000Z'");
    }

    private static JSONObject event(String title) throws Exception {
        return new JSONObject().put("eventId", title).put("calendarId", "c1").put("title", title).put("color", "#5B5BF0");
    }

    private JSONObject timed(String title, String start, String end) throws Exception {
        return event(title).put("allDay", false).put("startAt", iso(at(start))).put("endAt", iso(at(end)));
    }

    private static JSONObject allDay(String title, String start, String end) throws Exception {
        return event(title).put("allDay", true).put("startDate", start).put("endDate", end);
    }

    private List<WidgetAgenda.Event> parse(JSONObject... events) throws Exception {
        return WidgetAgenda.parse(new JSONObject().put("events", new JSONArray(Arrays.asList(events))), new JSONObject(), dates);
    }

    private String pick(List<WidgetAgenda.Event> events, String now) {
        WidgetAgenda.Event event = WidgetNextEvent.pick(events, at(now));
        return event == null ? null : event.title;
    }

    @Test
    public void 進行中の予定は次の予定の15分前まで出す() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            timed("朝会", "2026-12-22 10:00", "2026-12-22 11:00"),
            timed("検診", "2026-12-22 11:00", "2026-12-22 12:00")
        );
        assertEquals("朝会", pick(events, "2026-12-22 8:00"));
        assertEquals("朝会", pick(events, "2026-12-22 10:44"));
        assertEquals("検診", pick(events, "2026-12-22 10:45"));
        assertEquals("検診", pick(events, "2026-12-22 11:59"));
        assertNull(pick(events, "2026-12-22 12:00"));
    }

    @Test
    public void 重なった進行中の予定は後に始まったものを出す() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            timed("作業", "2026-12-22 9:00", "2026-12-22 18:00"),
            timed("相談", "2026-12-22 13:00", "2026-12-22 14:00")
        );
        assertEquals("相談", pick(events, "2026-12-22 13:30"));
        assertEquals("作業", pick(events, "2026-12-22 14:00"));
    }

    @Test
    public void 終日や長い予定は時刻のある予定を隠さず誕生日と祝日は出さない() throws Exception {
        JSONObject trip = timed("出張", "2026-12-21 9:00", "2026-12-24 18:00");
        JSONObject holiday = allDay("祝日", "2026-12-23", "2026-12-24").put("merged", "holidays");
        JSONObject meeting = timed("会議", "2026-12-24 10:00", "2026-12-24 11:00");
        String now = "2026-12-22 9:00";
        assertEquals("会議", pick(parse(trip, holiday, meeting), now));
        assertEquals("出張", pick(parse(trip, holiday), now));
        assertNull(pick(parse(holiday), now));
        assertEquals("会議", pick(parse(allDay("今日", "2026-12-22", "2026-12-23"), meeting), now));
        assertEquals("明日", pick(parse(allDay("明日", "2026-12-23", "2026-12-24"), meeting), now));
        assertEquals("会議", pick(parse(allDay("同じ日", "2026-12-24", "2026-12-25"), meeting), now));
    }

    @Test
    public void 開始までの時間は1時間以内なら秒まで先なら時間か日付() throws Exception {
        WidgetAgenda.Event event = parse(timed("会議", "2026-12-23 1:00", "2026-12-23 2:00")).get(0);
        assertTrue(WidgetNextEvent.countsDown(event, at("2026-12-23 0:00")));
        assertFalse(WidgetNextEvent.countsDown(event, at("2026-12-22 23:59")));
        assertFalse(WidgetNextEvent.countsDown(event, at("2026-12-23 1:00")));
        assertEquals(1, WidgetNextEvent.hoursUntil(event, at("2026-12-22 23:59"), dates));
        assertEquals(3, WidgetNextEvent.hoursUntil(event, at("2026-12-22 22:29"), dates));
        assertEquals(2, WidgetNextEvent.hoursUntil(event, at("2026-12-22 22:30"), dates));
        assertEquals(12, WidgetNextEvent.hoursUntil(event, at("2026-12-22 13:00"), dates));
        // 日が違い、12 時間より先なら日付で出す。
        assertEquals(0, WidgetNextEvent.hoursUntil(event, at("2026-12-22 12:59"), dates));
    }

    @Test
    public void 日時の行() throws Exception {
        long now = at("2026-12-22 9:00");
        List<WidgetAgenda.Event> events = parse(
            timed("今日", "2026-12-22 10:00", "2026-12-22 11:00"),
            timed("夜", "2026-12-22 22:00", "2026-12-23 2:00"),
            timed("明日", "2026-12-23 10:00", "2026-12-23 11:00"),
            timed("時刻だけ", "2026-12-22 12:00", "2026-12-22 12:00"),
            allDay("終日", "2026-12-25", "2026-12-26"),
            allDay("旅行", "2026-12-25", "2026-12-28"),
            allDay("途中", "2026-12-21", "2026-12-24")
        );
        String[] withDay = { "10:00〜11:00", "22:00〜明日 2:00", "明日 10:00〜11:00", "12:00", "終日", "終日 ・ 3 日間", "終日 ・ 2/3 日目" };
        for (int index = 0; index < withDay.length; index++) {
            assertEquals(withDay[index], WidgetNextEvent.time(events.get(index), now, dates, true));
        }
        assertEquals("10:00〜11:00", WidgetNextEvent.time(events.get(2), now, dates, false));
    }

    private WidgetAgenda.Event place(String location, String conferenceUrl) throws Exception {
        return parse(
            allDay("予定", "2026-12-22", "2026-12-23").put("location", location).put("conferenceUrl", conferenceUrl == null ? JSONObject.NULL : conferenceUrl)
        ).get(0);
    }

    @Test
    public void 会議のリンクと地図() throws Exception {
        WidgetAgenda.Event clinic = place("みなと歯科\n 2 階", null);
        assertNull(WidgetNextEvent.meetingUrl(clinic));
        assertNull(WidgetNextEvent.locationUrl(clinic));
        assertEquals("みなと歯科 2 階", WidgetNextEvent.mapQuery(clinic));

        WidgetAgenda.Event teams = place("Microsoft Teams 会議", "https://teams.microsoft.com/l/x");
        assertEquals("https://teams.microsoft.com/l/x", WidgetNextEvent.meetingUrl(teams));
        assertNull(WidgetNextEvent.mapQuery(teams));
        assertEquals("東京駅", WidgetNextEvent.mapQuery(place("東京駅", "https://meet.google.com/a")));

        WidgetAgenda.Event zoom = place("Zoom（https://zoom.us/j/1?pwd=a）", null);
        assertEquals("https://zoom.us/j/1?pwd=a", WidgetNextEvent.locationUrl(zoom));
        assertNull(WidgetNextEvent.mapQuery(zoom));

        assertNull(WidgetNextEvent.meetingUrl(place("", "javascript:alert(1)")));
        assertNull(WidgetNextEvent.meetingUrl(place("", "intent://x https://example.com")));
        assertNull(WidgetNextEvent.mapQuery(place("", null)));
    }

    @Test
    public void 描き直すのは選ぶ予定や書き方が変わるとき() throws Exception {
        List<WidgetAgenda.Event> events = parse(
            timed("会議", "2026-12-22 14:00", "2026-12-22 15:00"),
            timed("検診", "2026-12-22 16:00", "2026-12-22 17:00")
        );
        String[] expected = { "11:30", "12:30", "13:00", "13:45", "14:00", "15:00", "15:45", "16:00", "17:00" };
        long now = at("2026-12-22 11:00");
        for (String time : expected) {
            now = WidgetNextEvent.nextChange(events, now, dates);
            assertEquals(iso(at("2026-12-22 " + time)), iso(now));
        }
        assertEquals(at("2026-12-23 0:00"), WidgetNextEvent.nextChange(events, now, dates));
    }

    @Test
    public void アラームは75パーセント遅れても目的の時刻を過ぎない() {
        long target = 3_600_000;
        long now = 0;
        int count = 0;
        while (now < target) {
            long alarm = WidgetNextEvent.alarmAt(now, target);
            assertTrue(alarm > now);
            // 残りが 10 秒以下なら、Android は遅らせない。
            now = target - now <= 10_000 ? alarm : alarm + (alarm - now) * 3 / 4;
            assertTrue(now <= target);
            count++;
        }
        assertEquals(target, now);
        assertTrue(count < 20);
    }
}
