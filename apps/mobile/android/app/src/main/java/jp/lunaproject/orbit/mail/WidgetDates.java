package jp.lunaproject.orbit.mail;

import java.util.Calendar;
import java.util.Locale;
import java.util.TimeZone;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONObject;

/**
 * ウィジェットに出す日付と時刻。利用者の書式の設定 (設定「日付と時刻」) に従う。
 * 書式の読み方と「今日」などの言葉の付け方は、画面・サーバーと同じ (@orbit/core の date-format.ts、
 * apps/web の lib/format.ts の formatListDate)。
 *
 * java.time は Android 8 からなので使わない (このアプリは Android 7 から動く)。日は 1970-01-01 からの
 * 日数 (その場所の日付) の long で表す。
 */
final class WidgetDates {

    static final long DAY_MS = 24L * 60 * 60 * 1000;

    private static final String[] WEEKDAYS = { "日", "月", "火", "水", "木", "金", "土" };
    private static final Pattern TOKEN = Pattern.compile(
        "'[^']*'?|\"[^\"]*\"?|\\\\.?|yyyy|yy|y|MMMM|MMM|MM|M|dddd|ddd|dd|d|HH|H|hh|h|mm|m|ss|s|tt"
    );
    private static final TimeZone UTC = TimeZone.getTimeZone("UTC");

    final TimeZone zone;
    private final String shortDate;
    private final String monthDay;
    private final String shortTime;
    private final boolean relativeDays;
    private final boolean listTime;

    /** format はサーバーの応答の dateFormat。無い項目は標準の書式にする。 */
    WidgetDates(TimeZone zone, JSONObject format) {
        this.zone = zone;
        this.shortDate = format(format, "shortDateFormat", "yyyy/MM/dd");
        this.monthDay = format(format, "monthDayFormat", "M/d");
        this.shortTime = format(format, "shortTimeFormat", "H:mm");
        this.relativeDays = format == null || format.optBoolean("relativeDays", true);
        this.listTime = format != null && "datetime".equals(format.optString("listDate"));
    }

    private static String format(JSONObject source, String key, String fallback) {
        String value = source == null ? "" : source.optString(key, "");
        return value.trim().isEmpty() ? fallback : value;
    }

    // -----------------------------------------------------------------------
    // 日の計算
    // -----------------------------------------------------------------------

    /** その時刻の日。 */
    long dayOf(long time) {
        return Math.floorDiv(time + zone.getOffset(time), DAY_MS);
    }

    /** その日の 0 時の時刻。夏時間の切り替えで 0 時が無い日は、その日の最初の時刻。 */
    long startOf(long day) {
        Calendar calendar = Calendar.getInstance(zone, Locale.ROOT);
        int[] parts = ymd(day);
        calendar.clear();
        calendar.set(parts[0], parts[1] - 1, parts[2]);
        return calendar.getTimeInMillis();
    }

    /** "2026-12-22" の日。読めなければ例外。 */
    static long parseDay(String value) {
        String[] parts = value.split("-");
        if (parts.length != 3) throw new IllegalArgumentException(value);
        return dayAt(Integer.parseInt(parts[0]), Integer.parseInt(parts[1]), Integer.parseInt(parts[2]));
    }

    static long dayAt(int year, int month, int day) {
        Calendar calendar = Calendar.getInstance(UTC, Locale.ROOT);
        calendar.clear();
        calendar.set(year, month - 1, day);
        return Math.floorDiv(calendar.getTimeInMillis(), DAY_MS);
    }

    /** 年、月 (1〜12)、日。 */
    static int[] ymd(long day) {
        Calendar calendar = utc(day * DAY_MS);
        return new int[] {
            calendar.get(Calendar.YEAR),
            calendar.get(Calendar.MONTH) + 1,
            calendar.get(Calendar.DAY_OF_MONTH),
        };
    }

    static String isoDay(long day) {
        int[] parts = ymd(day);
        return String.format(Locale.ROOT, "%04d-%02d-%02d", parts[0], parts[1], parts[2]);
    }

    /** 日曜 0 〜 土曜 6 (1970-01-01 は木曜)。 */
    static int weekday(long day) {
        return (int) Math.floorMod(day + 4, 7L);
    }

    static String weekdayName(long day) {
        return WEEKDAYS[weekday(day)] + "曜日";
    }

    private static Calendar utc(long time) {
        Calendar calendar = Calendar.getInstance(UTC, Locale.ROOT);
        calendar.setTimeInMillis(time);
        return calendar;
    }

    // -----------------------------------------------------------------------
    // 文字にする
    // -----------------------------------------------------------------------

    /** 「9:05」。 */
    String time(long time) {
        return format(time + zone.getOffset(time), shortTime);
    }

    /** メールの一覧の日時。「今日 9:05」「昨日 18:40」、それより前は「12/19」、去年以前は「2025/12/19」。 */
    String list(long time, long now) {
        long day = dayOf(time);
        long today = dayOf(now);
        String word = day <= today ? word(day - today) : null;
        if (word != null) return word + " " + time(time);
        String date = date(day, today);
        if (listTime) return date + " " + time(time);
        return day == today ? time(time) : date;
    }

    /** 幅の狭い一覧の日時。今日は時刻だけ、昨日と一昨日は言葉だけ、ほかは一覧と同じ日付。 */
    String shortList(long time, long now) {
        long day = dayOf(time);
        long today = dayOf(now);
        if (day == today) return time(time);
        String word = day < today ? word(day - today) : null;
        return word != null ? word : date(day, today);
    }

    /** 予定の日の見出し。「明日」「12/25 (金)」。 */
    String dayLabel(long day, long today) {
        String word = word(day - today);
        return word != null ? word : dayWithWeekday(day, today);
    }

    /** 今日の見出し。「今日 12/22 (火)」。 */
    String todayLabel(long today) {
        String word = word(0);
        String date = dayWithWeekday(today, today);
        return word != null ? word + " " + date : date;
    }

    /** 「2026年12月」。 */
    static String monthTitle(long day) {
        int[] parts = ymd(day);
        return parts[0] + "年" + parts[1] + "月";
    }

    private String dayWithWeekday(long day, long today) {
        String format = dateFormat(day, today);
        String text = format(day * DAY_MS, format);
        return hasWeekday(format) ? text : text + " (" + WEEKDAYS[weekday(day)] + ")";
    }

    private String date(long day, long today) {
        return format(day * DAY_MS, dateFormat(day, today));
    }

    private String dateFormat(long day, long today) {
        return ymd(day)[0] == ymd(today)[0] ? monthDay : shortDate;
    }

    /** 今日から offset 日離れた日の言葉。無いか、言葉を使わない設定なら null。 */
    private String word(long offset) {
        if (!relativeDays) return null;
        if (offset == -2) return "一昨日";
        if (offset == -1) return "昨日";
        if (offset == 0) return "今日";
        if (offset == 1) return "明日";
        if (offset == 2) return "明後日";
        return null;
    }

    private static boolean hasWeekday(String format) {
        Matcher matcher = TOKEN.matcher(format);
        while (matcher.find()) {
            if ("ddd".equals(matcher.group()) || "dddd".equals(matcher.group())) return true;
        }
        return false;
    }

    /** 書式に従って文字にする。local は、その場所の時計の値を UTC とみなした時刻。 */
    static String format(long local, String format) {
        Calendar at = utc(local);
        Matcher matcher = TOKEN.matcher(format);
        StringBuilder result = new StringBuilder();
        int end = 0;
        while (matcher.find()) {
            result.append(format, end, matcher.start()).append(token(matcher.group(), at));
            end = matcher.end();
        }
        return result.append(format, end, format.length()).toString();
    }

    private static String token(String token, Calendar at) {
        int hour = at.get(Calendar.HOUR_OF_DAY);
        int hour12 = hour % 12 == 0 ? 12 : hour % 12;
        int year = at.get(Calendar.YEAR);
        int month = at.get(Calendar.MONTH) + 1;
        int day = at.get(Calendar.DAY_OF_MONTH);
        String weekday = WEEKDAYS[at.get(Calendar.DAY_OF_WEEK) - 1];
        switch (token) {
            case "yyyy":
                return pad(year, 4);
            case "yy":
                return pad(year % 100, 2);
            case "y":
                return String.valueOf(year % 100);
            case "MMMM":
            case "MMM":
                return month + "月";
            case "MM":
                return pad(month, 2);
            case "M":
                return String.valueOf(month);
            case "dddd":
                return weekday + "曜日";
            case "ddd":
                return weekday;
            case "dd":
                return pad(day, 2);
            case "d":
                return String.valueOf(day);
            case "HH":
                return pad(hour, 2);
            case "H":
                return String.valueOf(hour);
            case "hh":
                return pad(hour12, 2);
            case "h":
                return String.valueOf(hour12);
            case "mm":
                return pad(at.get(Calendar.MINUTE), 2);
            case "m":
                return String.valueOf(at.get(Calendar.MINUTE));
            case "ss":
                return pad(at.get(Calendar.SECOND), 2);
            case "s":
                return String.valueOf(at.get(Calendar.SECOND));
            case "tt":
                return hour < 12 ? "午前" : "午後";
            default:
                break;
        }
        // 囲んだ文字 ('…' / "…") と \ の後ろの 1 文字は、そのまま出す。
        if (token.startsWith("\\")) return token.substring(1);
        boolean closed = token.length() > 1 && token.charAt(token.length() - 1) == token.charAt(0);
        return token.substring(1, closed ? token.length() - 1 : token.length());
    }

    private static String pad(int value, int length) {
        return String.format(Locale.ROOT, "%0" + length + "d", value);
    }
}
