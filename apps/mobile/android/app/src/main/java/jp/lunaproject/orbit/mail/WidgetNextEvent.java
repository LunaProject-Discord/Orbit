package jp.lunaproject.orbit.mail;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** 「次の予定」のウィジェットに出す 1 件の選び方と、その文字。 */
final class WidgetNextEvent {

    static final long MINUTE_MS = 60_000;
    static final long HOUR_MS = 60 * MINUTE_MS;

    /** 進行中の予定があっても、次の予定がこれより近ければ次の予定に替える。 */
    static final long SOON_MS = 15 * MINUTE_MS;
    /** 残りがこれ以下なら、秒まで動く残り時間を出す。 */
    static final long COUNTDOWN_MS = HOUR_MS;
    /** 日が変わったあとの予定でも、これより近ければ日付ではなく「約 3 時間後」と出す。 */
    private static final long HOURS_MS = 12 * HOUR_MS;

    /** アラームが遅れない範囲。これより先の時刻は、手前で一度起きて登録し直す。 */
    private static final long EXACT_MS = 10_000;

    private static final Pattern URL = Pattern.compile("https?://[^\\s<>\"'、。，「」（）]+", Pattern.CASE_INSENSITIVE);
    /** 地図で探しても意味の無い場所。 */
    private static final Pattern ONLINE = Pattern.compile(
        "(microsoft )?teams( ?会議| meeting)?|zoom( ?会議| meeting)?|google meet|(オンライン|web|ウェブ|ビデオ)( ?会議| ?ミーティング)?|online( meeting)?|リモート|電話",
        Pattern.CASE_INSENSITIVE
    );

    private WidgetNextEvent() {}

    // -----------------------------------------------------------------------
    // 1 件を選ぶ
    // -----------------------------------------------------------------------

    /** 終日の予定と 24 時間以上の予定 (出張など)。間に入る会議を隠さないよう、後回しにする。 */
    private static boolean isLong(WidgetAgenda.Event event) {
        return event.allDay || event.end - event.start >= WidgetDates.DAY_MS;
    }

    /**
     * 次の 1 件。無ければ null。誕生日と祝日は選ばない。
     *   1. 進行中の予定 (いちばん後に始まったもの)。次の予定が 15 分以内に始まるなら、次の予定
     *   2. これから始まる予定。終日の予定は、時刻のある予定より前の日のときだけ
     *   3. 何日も続いている途中の予定
     */
    static WidgetAgenda.Event pick(List<WidgetAgenda.Event> events, long now) {
        WidgetAgenda.Event ongoing = null;
        WidgetAgenda.Event upcoming = null;
        WidgetAgenda.Event upcomingLong = null;
        WidgetAgenda.Event ongoingLong = null;
        for (WidgetAgenda.Event event : events) {
            if (event.merged || event.ended(now)) continue;
            boolean started = event.start <= now;
            if (isLong(event)) {
                if (started) ongoingLong = earlier(ongoingLong, event);
                else upcomingLong = earlier(upcomingLong, event);
            } else if (!started) {
                upcoming = earlier(upcoming, event);
            } else if (ongoing == null || event.start > ongoing.start) {
                ongoing = event;
            }
        }
        if (ongoing != null) {
            return upcoming != null && upcoming.start - now <= SOON_MS ? upcoming : ongoing;
        }
        if (upcomingLong != null && (upcoming == null || upcomingLong.firstDay < upcoming.firstDay)) return upcomingLong;
        return upcoming != null ? upcoming : ongoingLong;
    }

    private static WidgetAgenda.Event earlier(WidgetAgenda.Event current, WidgetAgenda.Event event) {
        return current == null || event.start < current.start ? event : current;
    }

    // -----------------------------------------------------------------------
    // 文字
    // -----------------------------------------------------------------------

    /** 秒まで動く残り時間を出すか。 */
    static boolean countsDown(WidgetAgenda.Event event, long now) {
        return !event.allDay && event.start > now && event.start - now <= COUNTDOWN_MS;
    }

    /** 開始までの時間 (約 N 時間後)。日付で出すときは 0。 */
    static int hoursUntil(WidgetAgenda.Event event, long now, WidgetDates dates) {
        long left = event.start - now;
        if (event.allDay || left <= COUNTDOWN_MS) return 0;
        if (left > HOURS_MS && event.firstDay != dates.dayOf(now)) return 0;
        // ちょうど半分は切り捨てる (nextChange の時刻に描き直したとき、もう次の書き方になっているように)。
        return (int) ((left + HOUR_MS / 2 - 1) / HOUR_MS);
    }

    /** 予定の日時。日付を別に出しているとき (withDay が false) は、始まる日の日付を省く。 */
    static String time(WidgetAgenda.Event event, long now, WidgetDates dates, boolean withDay) {
        long today = dates.dayOf(now);
        long days = event.lastDay - event.firstDay + 1;
        if (event.allDay) {
            if (days == 1) return WidgetAgenda.ALL_DAY;
            boolean started = event.firstDay <= today;
            return WidgetAgenda.ALL_DAY + " ・ " + (started ? (today - event.firstDay + 1) + "/" + days + " 日目" : days + " 日間");
        }
        String start = (withDay && event.firstDay != today ? dates.dayLabel(event.firstDay, today) + " " : "") + dates.time(event.start);
        if (event.end == event.start) return start;
        String endDay = days > 1 ? dates.dayLabel(event.lastDay, today) + " " : "";
        return start + "〜" + endDay + dates.time(event.end);
    }

    // -----------------------------------------------------------------------
    // 開くリンクと地図
    // -----------------------------------------------------------------------

    /** 場所に書かれた URL。無ければ null。 */
    static String locationUrl(WidgetAgenda.Event event) {
        Matcher matcher = URL.matcher(event.location);
        return matcher.find() ? matcher.group() : null;
    }

    /** 会議の URL (http / https だけ)。無ければ null。 */
    static String meetingUrl(WidgetAgenda.Event event) {
        String url = event.conferenceUrl;
        return url != null && URL.matcher(url).lookingAt() && !url.matches("(?s).*\\s.*") ? url : null;
    }

    /** 1 行にした場所。URL は長いので除く。 */
    static String place(WidgetAgenda.Event event) {
        return URL.matcher(event.location).replaceAll(" ").replaceAll("\\s+", " ").trim();
    }

    /** 地図で探す文字。オンラインの場所や、場所が無いときは null。 */
    static String mapQuery(WidgetAgenda.Event event) {
        String place = place(event);
        if (place.isEmpty() || locationUrl(event) != null || ONLINE.matcher(place).matches()) return null;
        return place;
    }

    // -----------------------------------------------------------------------
    // 描き直す時刻
    // -----------------------------------------------------------------------

    /** 次に表示が変わる時刻 (選ぶ予定が替わる、残り時間の書き方が変わる、日が変わる)。 */
    static long nextChange(List<WidgetAgenda.Event> events, long now, WidgetDates dates) {
        long next = dates.startOf(dates.dayOf(now) + 1);
        for (WidgetAgenda.Event event : events) {
            if (event.merged || event.ended(now)) continue;
            next = sooner(next, event.start - SOON_MS, now);
            next = sooner(next, event.start, now);
            next = sooner(next, event.end, now);
        }
        WidgetAgenda.Event picked = pick(events, now);
        if (picked == null || picked.allDay || picked.start <= now) return next;
        next = sooner(next, picked.start - COUNTDOWN_MS, now);
        next = sooner(next, picked.start - HOURS_MS, now);
        int hours = hoursUntil(picked, now, dates);
        // 「約 3 時間後」は、残りが 2 時間半を切ると「約 2 時間後」になる。
        if (hours > 1) next = sooner(next, picked.start - hours * HOUR_MS + HOUR_MS / 2, now);
        return next;
    }

    private static long sooner(long next, long time, long now) {
        return time > now ? Math.min(next, time) : next;
    }

    /**
     * target に描き直すために、次に起きる時刻。Android は正確でないアラームを、残り時間の 75% まで
     * 遅らせることがある (1 時間後のアラームなら最大 45 分)。遅れても target を過ぎない手前で一度起き、
     * 登録し直しながら近づく。
     */
    static long alarmAt(long now, long target) {
        long left = target - now;
        return left <= EXACT_MS ? target : now + left * 4 / 7;
    }
}
