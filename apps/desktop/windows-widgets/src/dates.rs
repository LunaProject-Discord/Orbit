//! ウィジェットに出す日付と時刻。利用者の書式の設定 (設定「日付と時刻」) に従う。
//! 書式の読み方と「今日」などの言葉の付け方は、画面・サーバーと同じ (@orbit/core の date-format.ts、
//! apps/web の lib/format.ts の formatListDate)。Android の WidgetDates.java と同じ内容。
use chrono::{DateTime, Datelike, Days, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Timelike};
use serde_json::Value;

const WEEKDAYS: [&str; 7] = ["日", "月", "火", "水", "木", "金", "土"];

pub struct Dates<Z: TimeZone> {
    zone: Z,
    short_date: String,
    month_day: String,
    short_time: String,
    relative_days: bool,
    list_time: bool,
}

impl<Z: TimeZone> Dates<Z> {
    /// format はサーバーの応答の dateFormat。無い項目は標準の書式にする。
    pub fn new(zone: Z, format: &Value) -> Self {
        let read = |key: &str, fallback: &str| match format[key].as_str() {
            Some(value) if !value.trim().is_empty() => value.to_owned(),
            _ => fallback.to_owned(),
        };
        Self {
            zone,
            short_date: read("shortDateFormat", "yyyy/MM/dd"),
            month_day: read("monthDayFormat", "M/d"),
            short_time: read("shortTimeFormat", "H:mm"),
            relative_days: format["relativeDays"].as_bool().unwrap_or(true),
            list_time: format["listDate"] == "datetime",
        }
    }

    /// サーバーの時刻 ("2026-12-22T00:05:00.000Z") を、その場所の時計の値にする。
    pub fn parse(&self, value: &str) -> Option<NaiveDateTime> {
        let time = DateTime::parse_from_rfc3339(value).ok()?;
        Some(time.with_timezone(&self.zone).naive_local())
    }

    /// 「9:05」。
    pub fn time(&self, at: NaiveDateTime) -> String {
        format(at, &self.short_time)
    }

    /// メールの一覧の日時。「今日 9:05」「昨日 18:40」、それより前は「12/19」、去年以前は「2025/12/19」。
    pub fn list(&self, at: NaiveDateTime, today: NaiveDate) -> String {
        let day = at.date();
        if day <= today {
            if let Some(word) = self.word(day, today) {
                return format!("{word} {}", self.time(at));
            }
        }
        let date = self.date(day, today);
        if self.list_time {
            format!("{date} {}", self.time(at))
        } else if day == today {
            self.time(at)
        } else {
            date
        }
    }

    /// 予定の日の見出し。「明日」「12/25 (金)」。
    pub fn day_label(&self, day: NaiveDate, today: NaiveDate) -> String {
        match self.word(day, today) {
            Some(word) => word.to_owned(),
            None => self.with_weekday(day, today),
        }
    }

    /// 今日の見出し。「今日 12/22 (火)」。
    pub fn today_label(&self, today: NaiveDate) -> String {
        let date = self.with_weekday(today, today);
        match self.word(today, today) {
            Some(word) => format!("{word} {date}"),
            None => date,
        }
    }

    fn with_weekday(&self, day: NaiveDate, today: NaiveDate) -> String {
        let format = self.date_format(day, today);
        let text = self.date(day, today);
        if tokens(format).any(|token| token == "ddd" || token == "dddd") {
            text
        } else {
            format!("{text} ({})", weekday(day))
        }
    }

    fn date(&self, day: NaiveDate, today: NaiveDate) -> String {
        format(day.and_time(NaiveTime::MIN), self.date_format(day, today))
    }

    fn date_format(&self, day: NaiveDate, today: NaiveDate) -> &str {
        if day.year() == today.year() {
            &self.month_day
        } else {
            &self.short_date
        }
    }

    /// 今日から離れた日の言葉。無いか、言葉を使わない設定なら None。
    fn word(&self, day: NaiveDate, today: NaiveDate) -> Option<&'static str> {
        if !self.relative_days {
            return None;
        }
        match (day - today).num_days() {
            -2 => Some("一昨日"),
            -1 => Some("昨日"),
            0 => Some("今日"),
            1 => Some("明日"),
            2 => Some("明後日"),
            _ => None,
        }
    }
}

pub fn weekday(day: NaiveDate) -> &'static str {
    WEEKDAYS[day.weekday().num_days_from_sunday() as usize]
}

pub fn add_days(day: NaiveDate, days: u64) -> NaiveDate {
    day.checked_add_days(Days::new(days)).unwrap_or(day)
}

/// 書式を、記号・囲んだ文字 ('…' / "…")・\ の後ろの 1 文字・そのほかの 1 文字に分ける。
fn tokens(format: &str) -> impl Iterator<Item = &str> {
    let mut rest = format;
    std::iter::from_fn(move || {
        let first = rest.chars().next()?;
        let length = match first {
            '\'' | '"' => match rest[1..].find(first) {
                Some(end) => end + 2,
                None => rest.len(),
            },
            '\\' => 1 + rest[1..].chars().next().map_or(0, char::len_utf8),
            _ => {
                let run = rest.chars().take_while(|&c| c == first).count();
                let allowed: &[usize] = match first {
                    'y' => &[4, 2, 1],
                    'M' | 'd' => &[4, 3, 2, 1],
                    'H' | 'h' | 'm' | 's' => &[2, 1],
                    't' => &[2],
                    _ => &[],
                };
                allowed
                    .iter()
                    .copied()
                    .find(|&length| length <= run)
                    .unwrap_or(first.len_utf8())
            }
        };
        let (token, next) = rest.split_at(length);
        rest = next;
        Some(token)
    })
}

/// 書式に従って文字にする。
fn format(at: NaiveDateTime, format: &str) -> String {
    let (_, hour12) = at.hour12();
    tokens(format)
        .map(|token| match token {
            "yyyy" => format!("{:04}", at.year()),
            "yy" => format!("{:02}", at.year() % 100),
            "y" => (at.year() % 100).to_string(),
            "MMMM" | "MMM" => format!("{}月", at.month()),
            "MM" => format!("{:02}", at.month()),
            "M" => at.month().to_string(),
            "dddd" => format!("{}曜日", weekday(at.date())),
            "ddd" => weekday(at.date()).to_owned(),
            "dd" => format!("{:02}", at.day()),
            "d" => at.day().to_string(),
            "HH" => format!("{:02}", at.hour()),
            "H" => at.hour().to_string(),
            "hh" => format!("{hour12:02}"),
            "h" => hour12.to_string(),
            "mm" => format!("{:02}", at.minute()),
            "m" => at.minute().to_string(),
            "ss" => format!("{:02}", at.second()),
            "s" => at.second().to_string(),
            "tt" => if at.hour() < 12 { "午前" } else { "午後" }.to_owned(),
            _ => literal(token).to_owned(),
        })
        .collect()
}

fn literal(token: &str) -> &str {
    for quote in ['\'', '"'] {
        if let Some(inner) = token.strip_prefix(quote) {
            return inner.strip_suffix(quote).unwrap_or(inner);
        }
    }
    token.strip_prefix('\\').unwrap_or(token)
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;
    use serde_json::json;

    fn tokyo(format: Value) -> Dates<FixedOffset> {
        Dates::new(FixedOffset::east_opt(9 * 3600).unwrap(), &format)
    }

    fn day(value: &str) -> NaiveDate {
        value.parse().unwrap()
    }

    #[test]
    fn 一覧の日時は今日から一昨日だけ言葉を付ける() {
        let dates = tokyo(Value::Null);
        let today = day("2026-12-22");
        let list = |value: &str| dates.list(dates.parse(value).unwrap(), today);
        assert_eq!(list("2026-12-22T00:05:00.000Z"), "今日 9:05");
        assert_eq!(list("2026-12-21T09:40:00.000Z"), "昨日 18:40");
        assert_eq!(list("2026-12-20T12:03:00.000Z"), "一昨日 21:03");
        assert_eq!(list("2026-12-18T12:03:00.000Z"), "12/18");
        assert_eq!(list("2025-12-18T12:03:00.000Z"), "2025/12/18");
    }

    #[test]
    fn 書式の設定に従う() {
        let dates = tokyo(json!({
            "shortDateFormat": "yyyy'年'M\"月\"d日",
            "monthDayFormat": "MMMd'日' (ddd)",
            "shortTimeFormat": "tt h:mm",
            "relativeDays": false,
            "listDate": "datetime",
        }));
        let today = day("2026-12-22");
        let at = dates.parse("2026-12-22T04:05:00.000Z").unwrap();
        assert_eq!(dates.list(at, today), "12月22日 (火) 午後 1:05");
        assert_eq!(dates.today_label(today), "12月22日 (火)");
        assert_eq!(
            dates.day_label(day("2027-01-01"), today),
            "2027年1月1日 (金)"
        );
        assert_eq!(format(at, r"\H''H'h"), "H13h");
    }

    #[test]
    fn 予定の見出し() {
        let dates = tokyo(Value::Null);
        let today = day("2026-12-22");
        assert_eq!(dates.today_label(today), "今日 12/22 (火)");
        assert_eq!(dates.day_label(day("2026-12-23"), today), "明日");
        assert_eq!(dates.day_label(day("2026-12-25"), today), "12/25 (金)");
    }
}
