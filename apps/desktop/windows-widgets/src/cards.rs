//! ウィジェットの見た目 (Adaptive Cards)。
//! ひな形 (template) と中身 (data) を分け、件名などの文字が `${…}` として解釈されないようにする。
use chrono::{Datelike, NaiveDate, NaiveDateTime, TimeZone};
use serde_json::{json, Value};

use crate::agenda;
use crate::dates::{add_days, weekday, Dates};
use crate::png;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash)]
pub enum Kind {
    Mail,
    Agenda,
}

impl Kind {
    /// package/AppxManifest.xml の Definition の Id から。
    pub fn from_definition(id: &str) -> Option<Kind> {
        match id {
            "Orbit_Mail" => Some(Kind::Mail),
            "Orbit_Agenda" => Some(Kind::Agenda),
            _ => None,
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Size {
    Small,
    Medium,
    Large,
}

impl Size {
    /// Windows App SDK の WidgetSize の値から。
    pub fn from_index(index: i32) -> Self {
        match index {
            0 => Size::Small,
            1 => Size::Medium,
            _ => Size::Large,
        }
    }
}

/// ウィジェットへ送る、ひな形と中身。
#[derive(Debug, PartialEq, Eq)]
pub struct Card {
    pub template: String,
    pub data: String,
}

const UNREAD: [u8; 3] = [0x5B, 0x5B, 0xF0];

/// 押したときに画面を開く操作。target はデスクトップ版の起動の引数 (provider.rs の open)。
fn open(target: &str) -> Value {
    json!({ "type": "Action.Execute", "verb": "open", "data": { "target": target } })
}

fn text(value: &str, extra: Value) -> Value {
    let mut block = json!({ "type": "TextBlock", "text": value, "spacing": "none" });
    if let (Some(block), Some(extra)) = (block.as_object_mut(), extra.as_object()) {
        block.extend(extra.clone());
    }
    block
}

fn title(value: &str) -> Value {
    text(value, json!({ "weight": "bolder" }))
}

fn subtle(value: &str) -> Value {
    text(value, json!({ "size": "small", "isSubtle": true }))
}

/// 件名などが Markdown (リンクや箇条書き) として解釈されないようにする。TextBlock は常に Markdown を読むので、
/// 記号の間や先頭に、幅の無い空白を挟む。
fn plain(value: &str) -> String {
    let value = value.replace("](", "]\u{200B}(");
    match value.chars().next() {
        Some(first) if first.is_ascii_digit() || "-+*".contains(first) => {
            format!("\u{200B}{value}")
        }
        _ => value,
    }
}

fn card(target: &str, body: Value, actions: Value, data: Value) -> Card {
    let template = json!({
        "type": "AdaptiveCard",
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "version": "1.5",
        "selectAction": open(target),
        "body": body,
        "actions": actions,
    });
    Card {
        template: template.to_string(),
        data: data.to_string(),
    }
}

fn button(title: &str, target: &str) -> Value {
    let mut action = open(target);
    action["title"] = json!(title);
    json!([action])
}

pub const OPEN_MAIL: &str = "mail";
pub const OPEN_CALENDAR: &str = "calendar";

/// 内容の代わりに出す文 (ログインしていない、読み込めないなど)。
pub fn message(kind: Kind, message: &str) -> Card {
    let target = match kind {
        Kind::Mail => OPEN_MAIL,
        Kind::Agenda => OPEN_CALENDAR,
    };
    let body = json!([text(
        "${message}",
        json!({ "wrap": true, "isSubtle": true, "horizontalAlignment": "center" })
    )]);
    card(target, body, json!([]), json!({ "message": message }))
}

/// 直前の取得に失敗しているときの、いつの内容かの行。
fn stale_line() -> Value {
    let mut line = subtle("${stale}");
    line["$when"] = json!("${stale != ''}");
    line["spacing"] = json!("small");
    line
}

/// 「メール」。response は GET /v1/widgets/mail の応答。
pub fn mail<Z: TimeZone>(
    response: &Value,
    size: Size,
    dates: &Dates<Z>,
    today: NaiveDate,
    stale: &str,
) -> Card {
    let limit = match size {
        Size::Small => 1,
        Size::Medium => 3,
        Size::Large => 6,
    };
    let unread = response["unreadCount"].as_u64().unwrap_or(0);
    let empty = Vec::new();
    let items: Vec<Value> = response["messages"]
        .as_array()
        .unwrap_or(&empty)
        .iter()
        .take(limit)
        .map(|message| {
            let subject = message["subject"].as_str().unwrap_or_default().trim();
            let at = message["receivedAt"]
                .as_str()
                .and_then(|at| dates.parse(at));
            json!({
                "target": format!("mail/{}", message["id"].as_str().unwrap_or_default()),
                "from": plain(message["from"].as_str().unwrap_or_default()),
                "subject": plain(if subject.is_empty() { "(件名なし)" } else { subject }),
                "time": at.map(|at| dates.list(at, today)).unwrap_or_default(),
                "unread": !message["seen"].as_bool().unwrap_or(false),
            })
        })
        .collect();
    let data = json!({
        "unread": if unread > 9999 { "9999+".to_owned() } else { unread.to_string() },
        "hasUnread": unread > 0,
        "none": items.is_empty(),
        "items": items,
        "dot": png::dot(UNREAD),
        "stale": stale,
    });
    let mut none = text(
        "メールはありません",
        json!({ "isSubtle": true, "spacing": "medium" }),
    );
    none["$when"] = json!("${none}");

    if size == Size::Small {
        let body = json!([
            { "type": "ColumnSet", "columns": [
                { "type": "Column", "width": "auto", "items": [
                    text("${unread}", json!({ "size": "extraLarge", "weight": "bolder" })),
                ]},
                { "type": "Column", "width": "stretch", "spacing": "small", "verticalContentAlignment": "bottom",
                  "items": [text("通の未読", json!({ "isSubtle": true }))] },
            ]},
            { "type": "Container", "$data": "${items}", "spacing": "small", "selectAction": open("${target}"),
              "items": [title("${from}"), subtle("${subject}")] },
            none,
        ]);
        return card(OPEN_MAIL, body, json!([]), data);
    }
    let body = json!([
        { "type": "ColumnSet", "columns": [
            { "type": "Column", "width": "auto", "items": [
                text("受信トレイ", json!({ "size": "medium", "weight": "bolder" })),
            ]},
            { "type": "Column", "width": "stretch", "spacing": "small", "verticalContentAlignment": "center",
              "$when": "${hasUnread}", "items": [subtle("未読 ${unread}")] },
        ]},
        { "type": "ColumnSet", "$data": "${items}", "spacing": "small", "selectAction": open("${target}"),
          "columns": [
            // 未読の丸の列。既読でも幅を空けて、差出人の位置をそろえる。
            { "type": "Column", "width": "8px", "verticalContentAlignment": "center", "items": [
                { "type": "Image", "url": "${$root.dot}", "width": "8px", "height": "8px",
                  "altText": "未読", "$when": "${unread}" },
            ]},
            { "type": "Column", "width": "stretch", "spacing": "small", "items": [
                text("${from}", json!({ "weight": "${if(unread, 'bolder', 'default')}" })),
                subtle("${subject}"),
            ]},
            { "type": "Column", "width": "auto", "spacing": "small", "items": [subtle("${time}")] },
        ]},
        none,
        stale_line(),
    ]);
    card(OPEN_MAIL, body, button("メールを作成", "compose"), data)
}

/// 並べる日数 (今日を含む)。サーバーから読む期間 (api.rs) と合わせる。
pub const AGENDA_DAYS: u64 = 15;

/// 「予定」。response は GET /v1/widgets/agenda の応答、calendars は端末でのカレンダーの表示と色。
pub fn agenda<Z: TimeZone>(
    response: &Value,
    calendars: &Value,
    size: Size,
    dates: &Dates<Z>,
    now: NaiveDateTime,
    stale: &str,
) -> Card {
    let today = now.date();
    let events = agenda::read(response, calendars, dates);
    let row = |row: &agenda::Row| {
        json!({ "event": {
            "target": event_target(row.event),
            "title": plain(&row.title),
            "detail": plain(&row.detail),
            "bar": png::bar(row.event.color),
        }})
    };
    let event_row = json!({
        "type": "ColumnSet", "$when": "${exists(event)}", "spacing": "small", "selectAction": open("${event.target}"),
        "columns": [
            { "type": "Column", "width": "4px", "verticalContentAlignment": "center", "items": [
                { "type": "Image", "url": "${event.bar}", "width": "4px", "height": "36px", "altText": "" },
            ]},
            { "type": "Column", "width": "stretch", "spacing": "small", "items": [
                title("${event.title}"), subtle("${event.detail}"),
            ]},
        ],
    });

    let todays = agenda::rows_on(&events, today, now, dates);
    if size == Size::Small {
        // 1 件だけ出すときは、時刻のある予定を終日の予定より先にする。
        let next = todays.iter().find(|row| !row.all_day).or(todays.first());
        let more = match todays.len() {
            0 => "今日の予定はありません".to_owned(),
            1 => String::new(),
            count => format!("ほか {} 件", count - 1),
        };
        let mut more_line = subtle("${more}");
        more_line["$when"] = json!("${more != ''}");
        more_line["spacing"] = json!("small");
        let mut item = event_row;
        item["$data"] = json!("${items}");
        let body = json!([title("${date}"), item, more_line]);
        let data = json!({
            "date": dates.today_label(today),
            "items": next.iter().map(|next| row(next)).collect::<Vec<_>>(),
            "more": more,
        });
        return card(OPEN_CALENDAR, body, json!([]), data);
    }

    // 入る高さの分だけ並べる (見出しは予定の半分ほどの高さ)。
    let weeks = if size == Size::Large {
        month(today)
    } else {
        Vec::new()
    };
    let mut room: i32 = if size == Size::Large { 7 } else { 8 };
    let mut items = Vec::new();
    for offset in 0..AGENDA_DAYS {
        let day = add_days(today, offset);
        let rows = if offset == 0 {
            &todays
        } else {
            &agenda::rows_on(&events, day, now, dates)
        };
        if rows.is_empty() && offset > 0 {
            continue;
        }
        // 見出しだけが最後に残らないようにする。
        if room < 3 {
            break;
        }
        let label = if offset == 0 {
            dates.today_label(day)
        } else {
            dates.day_label(day, today)
        };
        items.push(
            json!({ "label": label, "color": if offset == 0 { "accent" } else { "default" } }),
        );
        room -= 1;
        if rows.is_empty() {
            items.push(json!({ "note": "今日の予定はありません" }));
            room -= 1;
        }
        for shown in rows {
            if room < 2 {
                break;
            }
            items.push(row(shown));
            room -= 2;
        }
    }
    let mut label = text(
        "${label}",
        json!({ "size": "small", "weight": "bolder", "color": "${color}", "spacing": "small" }),
    );
    label["$when"] = json!("${exists(label)}");
    let mut note = subtle("${note}");
    note["$when"] = json!("${exists(note)}");
    let list = json!({
        "type": "Container", "$data": "${items}", "spacing": "small", "items": [label, note, event_row],
    });

    let mut body = Vec::new();
    if size == Size::Large {
        body.push(text(
            "${month}",
            json!({ "size": "medium", "weight": "bolder" }),
        ));
        body.push(json!({
            "type": "ColumnSet", "$data": "${weeks}", "spacing": "small",
            "columns": [{
                "type": "Column", "$data": "${days}", "width": "stretch", "spacing": "none",
                "items": [text("${text}", json!({
                    "size": "small", "horizontalAlignment": "center", "color": "${color}",
                    "weight": "${weight}", "isSubtle": "${subtle}",
                }))],
            }],
        }));
    }
    body.push(list);
    body.push(stale_line());
    let data = json!({
        "month": format!("{}年{}月", today.year(), today.month()),
        "weeks": weeks,
        "items": items,
        "stale": stale,
    });
    card(
        OPEN_CALENDAR,
        Value::Array(body),
        button("予定を作成", "calendar/new"),
        data,
    )
}

fn event_target(event: &agenda::Event) -> String {
    match &event.recurrence_id {
        Some(recurrence) => format!("calendar/events/{}?o={}", event.id, encode(recurrence)),
        None => format!("calendar/events/{}", event.id),
    }
}

fn encode(value: &str) -> String {
    value
        .bytes()
        .map(|byte| match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'.' | b'_' | b'~' => {
                (byte as char).to_string()
            }
            _ => format!("%{byte:02X}"),
        })
        .collect()
}

/// 今月のカレンダー (日曜始まり)。1 行目は曜日。
fn month(today: NaiveDate) -> Vec<Value> {
    let first = today.with_day(1).unwrap_or(today);
    let start = first - chrono::Duration::days(i64::from(first.weekday().num_days_from_sunday()));
    let color = |day: NaiveDate| match day.weekday() {
        chrono::Weekday::Sun => "attention",
        _ => "default",
    };
    let mut weeks = vec![json!({ "days": (0..7).map(|index| {
        let day = add_days(start, index);
        json!({ "text": weekday(day), "color": color(day), "weight": "default", "subtle": true })
    }).collect::<Vec<_>>() })];
    let mut week = start;
    while week <= first || week.month() == today.month() {
        weeks.push(json!({ "days": (0..7).map(|index| {
            let day = add_days(week, index);
            let current = day.month() == today.month();
            let is_today = day == today;
            json!({
                "text": if current { day.day().to_string() } else { " ".to_owned() },
                "color": if is_today { "accent" } else { color(day) },
                "weight": if is_today { "bolder" } else { "default" },
                "subtle": false,
            })
        }).collect::<Vec<_>>() }));
        week = add_days(week, 7);
    }
    weeks
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::FixedOffset;

    fn samples() -> (Value, Value) {
        let mail = |id: u32, from: &str, subject: &str, at: &str, seen: bool| {
            json!({ "id": format!("019aa0c2-7b3e-7c11-9d2f-0000000000{id:02}"), "from": from, "subject": subject,
                "receivedAt": at, "seen": seen, "snippet": "" })
        };
        let event = |title: &str, day: &str, from: &str, to: &str, place: &str, color: &str| {
            json!({ "eventId": "019aa0c2-7b3e-7c11-9d2f-0123456789ab", "recurrenceId": null, "calendarId": "c1",
                "title": title, "location": place, "allDay": false, "visible": true, "merged": null, "color": color,
                "startAt": format!("2026-12-{day}T{from}:00.000Z"), "endAt": format!("2026-12-{day}T{to}:00.000Z") })
        };
        (
            json!({ "unreadCount": 12, "messages": [
                mail(1, "三浦 里奈", "来週の打ち合わせの日程について", "2026-12-22T00:05:00.000Z", false),
                mail(2, "GitHub", "[Orbit] CI がすべて成功しました", "2026-12-21T23:42:00.000Z", false),
                mail(3, "北沢書店", "ご注文の商品 ${unread} を発送しました", "2026-12-21T22:30:00.000Z", false),
                mail(4, "高橋 悠", "Re: 資料の確認をお願いします。長い件名が 1 行に収まらないとき", "2026-12-21T09:40:00.000Z", true),
                mail(5, "みなと銀行", "12 月のご利用明細のお知らせ", "2026-12-21T03:15:00.000Z", true),
                mail(6, "Luna Project", "", "2026-12-20T12:03:00.000Z", true),
            ]}),
            json!({ "events": [
                event("週次ミーティング", "22", "01:00", "02:00", "オンライン", "#5B5BF0"),
                event("歯科検診", "22", "04:30", "05:30", "みなと歯科", "#0D9276"),
                event("デザインレビュー", "22", "07:00", "08:00", "", "#F9603A"),
                { "eventId": "019aa0c2-7b3e-7c11-9d2f-0123456789ac", "calendarId": "c1", "title": "資料の締め切り",
                  "allDay": true, "startDate": "2026-12-23", "endDate": "2026-12-24", "color": "#D9A514", "visible": true },
            ]}),
        )
    }

    /// 見本を環境変数 ORBIT_WIDGET_CARDS のフォルダーへ書き出す (見た目を確かめるため)。
    #[test]
    fn すべての種類と大きさのカードを作れる() {
        let (mail_response, agenda_response) = samples();
        let dates = Dates::new(FixedOffset::east_opt(9 * 3600).unwrap(), &Value::Null);
        let now = dates.parse("2026-12-22T00:30:00.000Z").unwrap();
        for (name, size) in [
            ("small", Size::Small),
            ("medium", Size::Medium),
            ("large", Size::Large),
        ] {
            let cards = [
                ("mail", mail(&mail_response, size, &dates, now.date(), "")),
                (
                    "agenda",
                    agenda(&agenda_response, &Value::Null, size, &dates, now, ""),
                ),
                (
                    "empty",
                    agenda(
                        &json!({}),
                        &Value::Null,
                        size,
                        &dates,
                        now,
                        "更新できていません",
                    ),
                ),
                (
                    "message",
                    message(Kind::Mail, "Orbit にログインしてください"),
                ),
            ];
            for (kind, card) in cards {
                let template: Value = serde_json::from_str(&card.template).unwrap();
                let data: Value = serde_json::from_str(&card.data).unwrap();
                assert!(!card.template.contains("三浦"), "中身はひな形に入れない");
                if let Ok(dir) = std::env::var("ORBIT_WIDGET_CARDS") {
                    let json = json!({ "template": template, "data": data });
                    std::fs::write(format!("{dir}/{kind}-{name}.json"), json.to_string()).unwrap();
                }
            }
        }
    }

    #[test]
    fn 月のカレンダーは_その月の週だけを出す() {
        // 2026 年 12 月は火曜始まりで 5 週、2026 年 2 月は日曜始まりでちょうど 4 週 (どちらも曜日の行を足す)。
        assert_eq!(month("2026-12-22".parse().unwrap()).len(), 6);
        assert_eq!(month("2026-02-10".parse().unwrap()).len(), 5);
    }

    #[test]
    fn 件名を_markdown_として読ませない() {
        assert_eq!(
            plain("[開く](https://example.com)"),
            "[開く]\u{200B}(https://example.com)"
        );
        assert_eq!(plain("- 項目"), "\u{200B}- 項目");
        assert_eq!(plain("会議"), "会議");
    }

    #[test]
    fn 繰り返しの予定は回も渡す() {
        assert_eq!(encode("2026-12-22T01:00:00Z"), "2026-12-22T01%3A00%3A00Z");
    }
}
