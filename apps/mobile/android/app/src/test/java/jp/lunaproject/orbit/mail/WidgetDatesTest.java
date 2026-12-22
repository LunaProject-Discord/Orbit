package jp.lunaproject.orbit.mail;

import static org.junit.Assert.assertEquals;

import java.util.TimeZone;
import org.json.JSONObject;
import org.junit.Test;

/** ウィジェットの日付と時刻。画面 (apps/web の lib/format.ts) と同じ表記になることを確かめる。 */
public class WidgetDatesTest {

    private static final TimeZone TOKYO = TimeZone.getTimeZone("Asia/Tokyo");
    private final WidgetDates dates = new WidgetDates(TOKYO, null);

    private static long at(String time) throws Exception {
        return WidgetAgenda.parseTime(time);
    }

    @Test
    public void 一覧の日時は今日から一昨日まで言葉を付ける() throws Exception {
        long now = at("2026-12-22T00:10:00.000Z");
        assertEquals("今日 9:05", dates.list(at("2026-12-22T00:05:00.000Z"), now));
        assertEquals("昨日 18:40", dates.list(at("2026-12-21T09:40:00.000Z"), now));
        assertEquals("一昨日 0:00", dates.list(at("2026-12-19T15:00:00.000Z"), now));
        assertEquals("12/19", dates.list(at("2026-12-19T14:59:00.000Z"), now));
        assertEquals("2025/12/22", dates.list(at("2025-12-22T00:00:00.000Z"), now));
        assertEquals("9:05", dates.shortList(at("2026-12-22T00:05:00.000Z"), now));
        assertEquals("昨日", dates.shortList(at("2026-12-21T09:40:00.000Z"), now));
    }

    @Test
    public void 利用者の書式に従う() throws Exception {
        long now = at("2026-12-22T00:10:00.000Z");
        WidgetDates custom = new WidgetDates(
            TOKYO,
            new JSONObject()
                .put("shortDateFormat", "yyyy年M月d日 (ddd)")
                .put("monthDayFormat", "MM-dd")
                .put("shortTimeFormat", "tt h:mm")
                .put("relativeDays", false)
                .put("listDate", "datetime")
        );
        assertEquals("12-22 午後 1:05", custom.list(at("2026-12-22T04:05:00.000Z"), now));
        assertEquals("2025年12月22日 (月) 午前 12:00", custom.list(at("2025-12-21T15:00:00.000Z"), now));
        assertEquals("12-22 (火)", custom.todayLabel(WidgetDates.parseDay("2026-12-22")));
    }

    @Test
    public void 予定の日の見出し() {
        long today = WidgetDates.parseDay("2026-12-30");
        assertEquals("今日 12/30 (水)", dates.todayLabel(today));
        assertEquals("明日", dates.dayLabel(today + 1, today));
        assertEquals("明後日", dates.dayLabel(today + 2, today));
        assertEquals("2027/01/02 (土)", dates.dayLabel(today + 3, today));
        assertEquals("2026年12月", WidgetDates.monthTitle(today));
        assertEquals("水曜日", WidgetDates.weekdayName(today));
    }

    @Test
    public void 囲んだ文字とエスケープはそのまま出す() {
        long local = WidgetDates.parseDay("2026-01-02") * WidgetDates.DAY_MS + 3_723_000;
        assertEquals("d日 2日 M1", WidgetDates.format(local, "'d日' d日 \\MM"));
        assertEquals("01:02:03", WidgetDates.format(local, "hh:mm:ss"));
    }

    @Test
    public void 日の始まりは夏時間の切り替えに従う() throws Exception {
        WidgetDates newYork = new WidgetDates(TimeZone.getTimeZone("America/New_York"), null);
        long day = WidgetDates.parseDay("2026-03-08");
        assertEquals(at("2026-03-08T05:00:00.000Z"), newYork.startOf(day));
        assertEquals(at("2026-03-09T04:00:00.000Z"), newYork.startOf(day + 1));
        assertEquals(day, newYork.dayOf(at("2026-03-09T03:59:00.000Z")));
        assertEquals("2026-03-08", WidgetDates.isoDay(day));
    }
}
