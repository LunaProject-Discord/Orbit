//! ウィジェットの見た目 (Adaptive Cards)。
//! ひな形 (template) と中身 (data) を分け、件名などの文字が `${…}` として解釈されないようにする。
use serde_json::{json, Value};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Size {
    Small,
    Medium,
    Large,
}

impl Size {
    /// Windows App SDK の WidgetSize の値から。
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn from_index(index: i32) -> Self {
        match index {
            0 => Size::Small,
            1 => Size::Medium,
            _ => Size::Large,
        }
    }
}

fn text(value: &str) -> Value {
    json!({ "type": "TextBlock", "text": value, "wrap": false })
}

fn with(mut value: Value, extra: Value) -> Value {
    if let (Some(target), Some(extra)) = (value.as_object_mut(), extra.as_object()) {
        for (key, item) in extra {
            target.insert(key.clone(), item.clone());
        }
    }
    value
}

fn subtle(value: &str) -> Value {
    with(
        text(value),
        json!({ "isSubtle": true, "size": "small", "spacing": "none" }),
    )
}

fn card(body: Vec<Value>, button: Option<(&str, &str)>) -> String {
    let mut card = json!({
        "type": "AdaptiveCard",
        "$schema": "http://adaptivecards.io/schemas/adaptive-card.json",
        "version": "1.5",
        "body": body,
    });
    if let Some((title, verb)) = button {
        card["actions"] = json!([{ "type": "Action.Execute", "title": title, "verb": verb }]);
    }
    card.to_string()
}

pub fn template(kind: &str, size: Size) -> String {
    if kind == "Orbit_Agenda" {
        agenda(size)
    } else {
        mail(size)
    }
}

fn mail(size: Size) -> String {
    let open = json!({ "type": "Action.Execute", "verb": "mail.open", "data": { "id": "${id}" } });
    if size == Size::Small {
        return card(
            vec![
                with(
                    text("${unread} 通の未読"),
                    json!({ "size": "extraLarge", "weight": "bolder" }),
                ),
                json!({
                    "type": "Container", "$data": "${items}", "selectAction": open,
                    "items": [with(text("${from}"), json!({ "weight": "bolder" })), subtle("${subject}")],
                }),
            ],
            None,
        );
    }
    card(
        vec![
            with(
                text("受信トレイ  未読 ${unread}"),
                json!({ "size": "medium", "weight": "bolder" }),
            ),
            json!({
                "type": "ColumnSet", "$data": "${items}", "selectAction": open, "spacing": "small",
                "columns": [
                    { "type": "Column", "width": "stretch", "items": [
                        with(text("${from}"), json!({ "weight": "${if(unread, 'bolder', 'default')}" })),
                        with(subtle("${subject}"), json!({ "isSubtle": "${!unread}" })),
                    ]},
                    { "type": "Column", "width": "auto", "items": [subtle("${time}")] },
                ],
            }),
            subtle("${note}"),
        ],
        Some(("新しいメール", "mail.compose")),
    )
}

fn agenda(size: Size) -> String {
    let events = json!({
        "type": "ColumnSet", "$data": "${items}", "spacing": "small",
        "selectAction": { "type": "Action.Execute", "verb": "calendar.open", "data": { "id": "${id}" } },
        "columns": [
            { "type": "Column", "width": "4px", "style": "${style}", "items": [text(" ")] },
            { "type": "Column", "width": "stretch", "items": [
                with(text("${title}"), json!({ "weight": "bolder" })),
                subtle("${when}"),
            ]},
        ],
    });
    let mut body = vec![
        with(
            text("${date}"),
            json!({ "size": "medium", "weight": "bolder" }),
        ),
        events,
    ];
    if size == Size::Small {
        return card(body, None);
    }
    body.push(subtle("${note}"));
    card(body, Some(("予定を追加", "calendar.create")))
}

/// 試作用の見本の中身。
pub fn sample_data(kind: &str, size: Size, clock: &str) -> String {
    let count = match size {
        Size::Small => 1,
        Size::Medium => 3,
        Size::Large => 6,
    };
    let note = format!("試作の見本 (更新 {clock})");
    if kind == "Orbit_Agenda" {
        let items: Vec<Value> = [
            ("週次ミーティング", "10:00 – 11:00・オンライン", "accent"),
            ("歯科検診", "13:30 – 14:30・みなと歯科", "good"),
            ("デザインレビュー", "16:00 – 17:00", "warning"),
            ("忘年会", "19:00 – 21:00・駅前", "attention"),
        ]
        .iter()
        .take(count)
        .enumerate()
        .map(|(id, (title, when, style))| json!({ "id": id, "title": title, "when": when, "style": style }))
        .collect();
        return json!({ "date": "今日の予定", "items": items, "note": note }).to_string();
    }
    let items: Vec<Value> = [
        ("三浦 里奈", "来週の打ち合わせの日程について", "今日 9:05", true),
        ("GitHub", "[Orbit] CI がすべて成功しました", "今日 8:42", true),
        ("北沢書店", "ご注文の商品 ${unread} を発送しました", "今日 7:30", true),
        ("高橋 悠", "Re: 資料の確認をお願いします", "昨日 18:40", false),
        ("みなと銀行", "12 月のご利用明細のお知らせ", "昨日 12:15", false),
        ("Luna Project", "年末年始の運用について", "一昨日 21:03", false),
    ]
    .iter()
    .take(count)
    .enumerate()
    .map(|(id, (from, subject, time, unread))| {
        json!({ "id": id, "from": from, "subject": subject, "time": time, "unread": unread })
    })
    .collect();
    json!({ "unread": 12, "items": items, "note": note }).to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_card_is_json() {
        for kind in ["Orbit_Mail", "Orbit_Agenda"] {
            for size in [Size::Small, Size::Medium, Size::Large] {
                serde_json::from_str::<Value>(&template(kind, size)).unwrap();
                serde_json::from_str::<Value>(&sample_data(kind, size, "9:00:00")).unwrap();
            }
        }
    }
}
