//! 「予定」に並べる予定。サーバーの応答 (GET /v1/widgets/agenda) を読み、日ごとの行にする。
//! 日の分け方と時刻の書き方は、画面の予定一覧 (apps/web の agenda.tsx) と同じ。
//! Android の WidgetAgenda.java と同じ内容。
use std::collections::HashSet;

use chrono::{NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use serde_json::Value;

use crate::dates::{add_days, Dates};

/// 1 件の予定 (繰り返しの予定は 1 回分)。時刻はその場所の時計の値。
#[derive(Clone, Debug)]
pub struct Event {
    pub id: String,
    pub recurrence_id: Option<String>,
    title: String,
    location: String,
    pub color: [u8; 3],
    all_day: bool,
    start: NaiveDateTime,
    end: NaiveDateTime,
    first_day: NaiveDate,
    last_day: NaiveDate,
}

/// ある日の 1 行。
#[derive(Debug)]
pub struct Row<'a> {
    pub event: &'a Event,
    pub title: String,
    pub detail: String,
    pub all_day: bool,
}

impl Event {
    fn read<Z: TimeZone>(json: &Value, color: &str, dates: &Dates<Z>) -> Option<Event> {
        let text = |key: &str| json[key].as_str().unwrap_or_default().trim().to_owned();
        let all_day = json["allDay"].as_bool().unwrap_or(false);
        let (start, end, first_day, last_day);
        if all_day {
            // endDate は、最後の日の翌日。
            first_day = json["startDate"].as_str()?.parse::<NaiveDate>().ok()?;
            let after = json["endDate"].as_str()?.parse::<NaiveDate>().ok()?;
            last_day = after.pred_opt()?.max(first_day);
            start = first_day.and_time(NaiveTime::MIN);
            end = add_days(last_day, 1).and_time(NaiveTime::MIN);
        } else {
            start = dates.parse(json["startAt"].as_str()?)?;
            end = json["endAt"]
                .as_str()
                .and_then(|value| dates.parse(value))
                .map_or(start, |end| end.max(start));
            first_day = start.date();
            // 0 時ちょうどに終わる予定は、前の日までとして扱う。
            last_day = if end > start && end.time() == NaiveTime::MIN {
                end.date().pred_opt()?
            } else {
                end.date()
            };
        }
        Some(Event {
            id: json["eventId"].as_str()?.to_owned(),
            recurrence_id: json["recurrenceId"].as_str().map(str::to_owned),
            title: text("title"),
            location: text("location"),
            color: read_color(color),
            all_day,
            start,
            end,
            first_day,
            last_day,
        })
    }

    /// 終わった予定か (終日の予定は、その日の間は終わらない)。
    fn ended(&self, now: NaiveDateTime) -> bool {
        if self.end > self.start {
            self.end <= now
        } else {
            self.start < now
        }
    }
}

/// サーバーと画面は "#RRGGBB" で渡す。読めなければ灰色。
fn read_color(value: &str) -> [u8; 3] {
    value
        .strip_prefix('#')
        .filter(|hex| hex.len() == 6)
        .and_then(|hex| u32::from_str_radix(hex, 16).ok())
        .map_or([0x88; 3], |rgb| {
            [(rgb >> 16) as u8, (rgb >> 8) as u8, rgb as u8]
        })
}

/// 出す予定を読む。calendars は画面が伝えた、この端末でのカレンダーごとの表示と色の一覧
/// (`[{ id, visible, color }]`)。伝わっていないカレンダーは、サーバーの値に従う。
pub fn read<Z: TimeZone>(response: &Value, calendars: &Value, dates: &Dates<Z>) -> Vec<Event> {
    let empty = Vec::new();
    let mut merged = HashSet::new();
    response["events"]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .filter_map(|json| {
            let local = calendars
                .as_array()
                .and_then(|list| list.iter().find(|item| item["id"] == json["calendarId"]))
                .unwrap_or(&Value::Null);
            let visible = local["visible"].as_bool().or(json["visible"].as_bool());
            if visible == Some(false) {
                return None;
            }
            let color = local["color"].as_str().or(json["color"].as_str());
            let event = Event::read(json, color.unwrap_or_default(), dates)?;
            // 複数のサービスにある同じ誕生日・祝日は 1 つにする (画面の dedupeMerged と同じ)。
            if let Some(kind) = json["merged"].as_str() {
                let name: String = event.title.split_whitespace().collect();
                if !merged.insert((kind.to_owned(), event.first_day, name)) {
                    return None;
                }
            }
            Some(event)
        })
        .collect()
}

/// その日の行 (終日が先、あとは始まる順)。終わった予定は除く。
pub fn rows_on<'a, Z: TimeZone>(
    events: &'a [Event],
    day: NaiveDate,
    now: NaiveDateTime,
    dates: &Dates<Z>,
) -> Vec<Row<'a>> {
    let mut rows: Vec<Row> = events
        .iter()
        .filter(|event| event.first_day <= day && day <= event.last_day && !event.ended(now))
        .map(|event| {
            let total = (event.last_day - event.first_day).num_days() + 1;
            let nth = (day - event.first_day).num_days() + 1;
            let time = if event.all_day {
                None
            } else if total == 1 {
                Some(format!(
                    "{}〜{}",
                    dates.time(event.start),
                    dates.time(event.end)
                ))
            } else if nth == 1 {
                Some(format!("{}〜", dates.time(event.start)))
            } else if nth == total {
                Some(format!("〜{}", dates.time(event.end)))
            } else {
                None
            };
            let all_day = time.is_none();
            let mut detail = time.unwrap_or_else(|| "終日".to_owned());
            if !event.location.is_empty() {
                let place: Vec<&str> = event.location.split_whitespace().collect();
                detail = format!("{detail} ・ {}", place.join(" "));
            }
            let mut title = if event.title.is_empty() {
                "(タイトルなし)".to_owned()
            } else {
                event.title.clone()
            };
            if total > 1 {
                title = format!("{title} ({nth}/{total} 日目)");
            }
            Row {
                event,
                title,
                detail,
                all_day,
            }
        })
        .collect();
    rows.sort_by_key(|row| (!row.all_day, row.event.start));
    rows
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;
    use serde_json::json;

    fn event(id: &str, start: &str, end: &str) -> Value {
        json!({ "eventId": id, "calendarId": "c1", "title": id, "location": "", "allDay": false,
            "startAt": start, "endAt": end, "color": "#5B5BF0", "visible": true, "merged": null })
    }

    fn rows(response: &Value, calendars: &Value, day: &str, now: &str) -> Vec<(String, String)> {
        let dates = Dates::new(FixedOffset::east_opt(9 * 3600).unwrap(), &Value::Null);
        let events = read(response, calendars, &dates);
        let now = dates.parse(now).unwrap();
        rows_on(&events, day.parse().unwrap(), now, &dates)
            .into_iter()
            .map(|row| (row.title, row.detail))
            .collect()
    }

    const NOW: &str = "2026-12-22T00:30:00.000Z"; // 9:30

    #[test]
    fn 終日を先にし終わった予定は出さない() {
        let mut place = event(
            "会議",
            "2026-12-22T01:00:00.000Z",
            "2026-12-22T02:00:00.000Z",
        );
        place["location"] = json!("本社\n 3 階");
        let response = json!({ "events": [
            event("終わった", "2026-12-21T23:00:00.000Z", "2026-12-22T00:00:00.000Z"),
            place,
            { "eventId": "休み", "calendarId": "c1", "title": "休み", "allDay": true,
              "startDate": "2026-12-22", "endDate": "2026-12-24", "color": "#ff0000", "visible": true },
        ]});
        let shown = rows(&response, &Value::Null, "2026-12-22", NOW);
        assert_eq!(
            shown,
            [
                ("休み (1/2 日目)".to_owned(), "終日".to_owned()),
                ("会議".to_owned(), "10:00〜11:00 ・ 本社 3 階".to_owned()),
            ]
        );
    }

    #[test]
    fn 日をまたぐ予定と_0_時に終わる予定() {
        let response = json!({ "events": [
            event("夜行", "2026-12-22T14:00:00.000Z", "2026-12-22T22:00:00.000Z"),
            event("夜会", "2026-12-22T12:00:00.000Z", "2026-12-22T15:00:00.000Z"),
        ]});
        let first = rows(&response, &Value::Null, "2026-12-22", NOW);
        assert_eq!(first[0], ("夜会".to_owned(), "21:00〜0:00".to_owned()));
        assert_eq!(
            first[1],
            ("夜行 (1/2 日目)".to_owned(), "23:00〜".to_owned())
        );
        let second = rows(&response, &Value::Null, "2026-12-23", NOW);
        assert_eq!(
            second,
            [("夜行 (2/2 日目)".to_owned(), "〜7:00".to_owned())]
        );
    }

    #[test]
    fn 端末で隠したカレンダーを除き_同じ祝日をまとめる() {
        let holiday = |id: &str, title: &str| {
            json!({ "eventId": id, "calendarId": "c2", "title": title, "allDay": true, "visible": false,
                "startDate": "2026-12-22", "endDate": "2026-12-23", "color": "#00ff00", "merged": "holiday" })
        };
        let response = json!({ "events": [
            event("隠す", "2026-12-22T01:00:00.000Z", "2026-12-22T02:00:00.000Z"),
            holiday("h1", "元 日"), holiday("h2", "元日"),
        ]});
        let calendars = json!([
            { "id": "c1", "visible": false, "color": "#000000" },
            { "id": "c2", "visible": true, "color": "#123456" },
        ]);
        let dates = Dates::new(FixedOffset::east_opt(9 * 3600).unwrap(), &Value::Null);
        let events = read(&response, &calendars, &dates);
        assert_eq!(events.len(), 1);
        assert_eq!(events[0].color, [0x12, 0x34, 0x56]);
    }
}
