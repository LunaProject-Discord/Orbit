package jp.lunaproject.orbit.mail;

import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 月のカレンダーのウィジェットの並べ方 (日曜始まり)。予定を週ごとの段に置く。
 * 置き方は、画面の月の表示 (apps/web の lib/calendar/layout.ts の layoutWeekRows と、
 * mobile-month.tsx の WeekChips) と同じ。
 */
final class WidgetMonth {

    /** この時間以上続く予定は、時刻付きでも日をまたぐ帯にする (画面の showsInAllDayRow と同じ)。 */
    private static final long BAR_MS = 24L * 60 * 60 * 1000;

    /** 週の中のひと続きの帯。day はその週の何日目か (日曜 0)。 */
    static final class Segment {

        final WidgetAgenda.Event event;
        final int day;
        final int span;
        /** 前の週 / 次の週へ続くか (その側は、週の端まで伸ばす)。 */
        final boolean fromBefore;
        final boolean toAfter;

        Segment(WidgetAgenda.Event event, int day, int span, boolean fromBefore, boolean toAfter) {
            this.event = event;
            this.day = day;
            this.span = span;
            this.fromBefore = fromBefore;
            this.toAfter = toAfter;
        }
    }

    /** 週に並べる内容。 */
    static final class Week {

        /** 段ごとの帯 (上の段から。段の中は日の順)。 */
        final List<List<Segment>> lanes = new ArrayList<>();
        /** 日ごとの、入りきらなかった予定の数。0 でなければ、最後の段のその日は空いている。 */
        final int[] hidden = new int[7];
    }

    private static final class Placed {

        final WidgetAgenda.Event event;
        final int from;
        final int to;
        int lane;

        Placed(WidgetAgenda.Event event, int from, int to) {
            this.event = event;
            this.from = from;
            this.to = to;
        }
    }

    final int year;
    /** 1〜12。 */
    final int month;
    /** 1 日と、次の月の 1 日。 */
    final long first;
    final long next;
    /** 最初の週の日曜日。 */
    final long start;
    final int weeks;

    WidgetMonth(int year, int month) {
        this.year = year;
        this.month = month;
        this.first = WidgetDates.dayAt(year, month, 1);
        this.next = month == 12 ? WidgetDates.dayAt(year + 1, 1, 1) : WidgetDates.dayAt(year, month + 1, 1);
        this.start = first - WidgetDates.weekday(first);
        this.weeks = (int) ((next - start + 6) / 7);
    }

    /** その日を含む月。 */
    static WidgetMonth of(long day) {
        int[] parts = WidgetDates.ymd(day);
        return new WidgetMonth(parts[0], parts[1]);
    }

    /** "2026-12" の月。読めなければ null。 */
    static WidgetMonth parse(String value) {
        if (value == null || !value.matches("[0-9]{4}-(0[1-9]|1[0-2])")) return null;
        return new WidgetMonth(Integer.parseInt(value.substring(0, 4)), Integer.parseInt(value.substring(5)));
    }

    /** "2026-12"。控えの名前と、押したときの行き先に使う。 */
    String id() {
        return WidgetDates.isoDay(first).substring(0, 7);
    }

    WidgetMonth previous() {
        return of(first - 1);
    }

    WidgetMonth following() {
        return of(next);
    }

    /** 最後の週の土曜日の翌日。 */
    long end() {
        return start + weeks * 7L;
    }

    boolean contains(long day) {
        return day >= first && day < next;
    }

    /** 塗りつぶした帯にする予定か (終日か、24 時間以上続く)。 */
    static boolean isBar(WidgetAgenda.Event event) {
        return event.allDay || event.end - event.start >= BAR_MS;
    }

    /** その予定を最後に出す日。24 時間未満で日をまたぐ予定は、始まる日だけに出す。 */
    private static long lastShownDay(WidgetAgenda.Event event) {
        return isBar(event) ? event.lastDay : event.firstDay;
    }

    /** その日に出す予定 (終日などの帯が先、あとは始まる順)。 */
    static List<WidgetAgenda.Event> eventsOn(List<WidgetAgenda.Event> events, long day) {
        List<WidgetAgenda.Event> result = new ArrayList<>();
        for (WidgetAgenda.Event event : events) {
            if (event.firstDay <= day && lastShownDay(event) >= day) result.add(event);
        }
        Collections.sort(result, (a, b) -> {
            if (isBar(a) != isBar(b)) return isBar(a) ? -1 : 1;
            return Long.compare(a.start, b.start);
        });
        return result;
    }

    /** 休日の色にする日。 */
    static Set<Long> daysOff(List<WidgetAgenda.Event> events) {
        Set<Long> days = new HashSet<>();
        for (WidgetAgenda.Event event : events) {
            if (!event.dayOff) continue;
            for (long day = event.firstDay; day <= event.lastDay; day++) days.add(day);
        }
        return days;
    }

    /**
     * 日曜日 sunday からの週に予定を置く。max は並べられる段の数。
     * 入りきらない日だけ、最後の段を「+n」のために空ける。
     */
    static Week week(List<WidgetAgenda.Event> events, long sunday, int max) {
        Week week = new Week();
        if (max < 1) return week;
        List<Placed> bars = new ArrayList<>();
        List<Placed> singles = new ArrayList<>();
        for (WidgetAgenda.Event event : events) {
            long from = event.firstDay - sunday;
            long to = lastShownDay(event) - sunday;
            if (to < 0 || from > 6) continue;
            (isBar(event) ? bars : singles).add(new Placed(event, (int) Math.max(0, from), (int) Math.min(6, to)));
        }
        // 帯を上の段から置き (早く始まる順、同じなら長い順)、1 日の予定は空いている段に詰める。
        Collections.sort(bars, (a, b) -> a.from != b.from ? a.from - b.from : b.to - a.to);
        Collections.sort(singles, (a, b) -> Long.compare(a.event.start, b.event.start));
        List<Placed> placed = new ArrayList<>(bars);
        placed.addAll(singles);
        List<boolean[]> used = new ArrayList<>();
        for (Placed item : placed) {
            while (!free(used, item)) item.lane++;
            while (used.size() <= item.lane) used.add(new boolean[7]);
            for (int day = item.from; day <= item.to; day++) used.get(item.lane)[day] = true;
        }

        int[] limits = new int[7];
        for (int day = 0; day < 7; day++) {
            boolean overflows = false;
            for (int lane = max; lane < used.size(); lane++) overflows |= used.get(lane)[day];
            limits[day] = overflows ? max - 1 : max;
            for (int lane = limits[day]; lane < used.size(); lane++) {
                if (used.get(lane)[day]) week.hidden[day]++;
            }
        }
        for (int lane = 0; lane < Math.min(max, used.size()); lane++) week.lanes.add(new ArrayList<>());
        for (Placed item : placed) {
            // 帯を、出せる日ごとのひと続きに分ける。
            int from = -1;
            for (int day = item.from; day <= item.to + 1; day++) {
                boolean fits = day <= item.to && item.lane < limits[day];
                if (fits && from < 0) from = day;
                if (fits || from < 0) continue;
                week.lanes.get(item.lane).add(
                    new Segment(
                        item.event,
                        from,
                        day - from,
                        from == 0 && item.event.firstDay < sunday,
                        day == 7 && lastShownDay(item.event) > sunday + 6
                    )
                );
                from = -1;
            }
        }
        for (List<Segment> lane : week.lanes) Collections.sort(lane, (a, b) -> a.day - b.day);
        return week;
    }

    private static boolean free(List<boolean[]> used, Placed item) {
        if (item.lane >= used.size()) return true;
        for (int day = item.from; day <= item.to; day++) {
            if (used.get(item.lane)[day]) return false;
        }
        return true;
    }
}
