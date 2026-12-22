//! 置いてあるウィジェットと、その描き直し。
//! ウィジェット ボードからの呼び出しでは覚えるだけにして、取得と更新は別のスレッドで行う
//! (呼び出しを待たせると、ウィジェット ボードがこのプログラムを終わらせることがある)。
use std::collections::{HashMap, HashSet};
use std::sync::{Condvar, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use chrono::{DateTime, Local, Utc};
use serde_json::Value;
use windows::core::{Result, HSTRING};

use crate::api::{self, Failure};
use crate::bindings::Microsoft::Windows::Widgets::Providers::{
    WidgetContext, WidgetManager, WidgetUpdateRequestOptions,
};
use crate::cards::{self, Card, Kind, Size};
use crate::config::{self, Config};
use crate::dates::Dates;
use crate::log::log;
use crate::provider::KeepAlive;

/// 見えている間に取得し直す間隔。
const REFRESH: Duration = Duration::from_secs(60);

struct Widget {
    kind: Kind,
    size: Size,
    /// ウィジェット ボードに見えている。
    active: bool,
    /// 最後に送った内容。
    shown: Option<Card>,
}

#[derive(Default)]
struct Board {
    widgets: HashMap<HSTRING, Widget>,
    /// 取得して描き直す種類。
    pending: HashSet<Kind>,
    /// 置いてあるウィジェットを、ウィジェット ボードに聞き直す。
    recover: bool,
    working: bool,
}

static BOARD: LazyLock<Mutex<Board>> = LazyLock::new(Mutex::default);
static CHANGED: Condvar = Condvar::new();

fn lock() -> MutexGuard<'static, Board> {
    BOARD.lock().unwrap_or_else(|error| error.into_inner())
}

/// WidgetContext は呼び出しの間しか使えないので、要るものを写し取る。
fn read(context: &WidgetContext) -> Result<Option<(HSTRING, Kind, Size, bool)>> {
    let Some(kind) = Kind::from_definition(&context.DefinitionId()?.to_string()) else {
        return Ok(None);
    };
    let size = Size::from_index(context.Size()?.0);
    Ok(Some((context.Id()?, kind, size, context.IsActive()?)))
}

/// 置かれた、または大きさが変わった。
pub fn place(context: &WidgetContext) -> Result<()> {
    if let Some((id, kind, size, active)) = read(context)? {
        update(id, kind, size, active);
    }
    Ok(())
}

/// ウィジェット ボードに見えるようになった。
pub fn activate(context: &WidgetContext) -> Result<()> {
    if let Some((id, kind, size, _)) = read(context)? {
        update(id, kind, size, true);
    }
    Ok(())
}

fn update(id: HSTRING, kind: Kind, size: Size, active: bool) {
    let mut board = lock();
    let widget = Widget {
        kind,
        size,
        active,
        shown: None,
    };
    board.widgets.insert(id, widget);
    board.pending.insert(kind);
    wake(board);
}

pub fn deactivate(id: &HSTRING) {
    if let Some(widget) = lock().widgets.get_mut(id) {
        widget.active = false;
    }
}

pub fn remove(id: &HSTRING) {
    lock().widgets.remove(id);
}

/// 置いてあるものをすべて描き直す (起動したとき、Orbit の本体に頼まれたとき)。
pub fn reload() {
    let mut board = lock();
    board.recover = true;
    wake(board);
}

fn wake(mut board: MutexGuard<Board>) {
    if board.working {
        CHANGED.notify_all();
        return;
    }
    board.working = true;
    drop(board);
    let alive = KeepAlive::new();
    std::thread::spawn(move || work(alive));
}

fn work(alive: KeepAlive) {
    let mut alive = Some(alive);
    loop {
        let mut board = lock();
        while board.pending.is_empty() && !board.recover {
            // 待つ間は、このプログラムが終わるのを妨げない。
            if alive.is_some() {
                drop(board);
                alive = None;
                board = lock();
                continue;
            }
            let active: Vec<Kind> = board
                .widgets
                .values()
                .filter(|w| w.active)
                .map(|w| w.kind)
                .collect();
            if active.is_empty() {
                board.working = false;
                return;
            }
            let (next, waited) = CHANGED
                .wait_timeout(board, REFRESH)
                .unwrap_or_else(|error| error.into_inner());
            board = next;
            if waited.timed_out() {
                board.pending.extend(active);
            }
        }
        let recover = std::mem::take(&mut board.recover);
        if !recover {
            let kinds = std::mem::take(&mut board.pending);
            drop(board);
            alive.get_or_insert_with(KeepAlive::new);
            for kind in kinds {
                refresh(kind);
            }
            continue;
        }
        drop(board);
        alive.get_or_insert_with(KeepAlive::new);
        if let Err(error) = restore() {
            log(&format!("置いてあるウィジェットを読めない: {error:?}"));
        }
    }
}

/// 置いてあるウィジェットを、ウィジェット ボードから読む。
fn restore() -> Result<()> {
    let infos = WidgetManager::GetDefault()?.GetWidgetInfos()?;
    for info in infos.iter().flatten() {
        let Some((id, kind, size, active)) = read(&info.WidgetContext()?)? else {
            continue;
        };
        let mut board = lock();
        board.widgets.entry(id).or_insert(Widget {
            kind,
            size,
            active,
            shown: None,
        });
    }
    let mut board = lock();
    let kinds: Vec<Kind> = board.widgets.values().map(|widget| widget.kind).collect();
    board.pending.extend(kinds);
    Ok(())
}

/// 1 つの種類を描き直す。控えがあれば先に出し、取得できたら出し直す。
fn refresh(kind: Kind) {
    let Some(config) = Config::load() else {
        config::forget();
        return message(kind, "Orbit にログインしてください");
    };
    let cached = config::cached(kind, &config);
    match &cached {
        Some((response, _)) => show(kind, response, ""),
        None => message(kind, "読み込み中…"),
    }
    let result = match kind {
        Kind::Mail => api::mail(&config),
        Kind::Agenda => api::agenda(&config, Local::now().date_naive()),
    };
    match result {
        Ok(response) => {
            config::save(kind, &config, &response, &Utc::now().to_rfc3339());
            show(kind, &response, "");
        }
        Err(Failure::SignedOut) => {
            config::forget();
            message(kind, "Orbit にログインしてください");
        }
        Err(Failure::Unsupported) => message(kind, "サーバーの更新が必要です"),
        Err(Failure::Failed(reason)) => {
            log(&format!("{kind:?} を取得できない: {reason}"));
            match cached {
                Some((response, at)) => {
                    let dates = Dates::new(Local, &response["dateFormat"]);
                    let at = dates
                        .parse(&at)
                        .map(|at| dates.list(at, Local::now().date_naive()))
                        .unwrap_or_default();
                    show(
                        kind,
                        &response,
                        &format!("更新できていません (最終更新: {at})"),
                    );
                }
                None => message(kind, "読み込めませんでした"),
            }
        }
    }
}

fn show(kind: Kind, response: &Value, stale: &str) {
    let now: DateTime<Local> = Local::now();
    let now = now.naive_local();
    let dates = Dates::new(Local, &response["dateFormat"]);
    let calendars = config::calendars();
    send(kind, |size| match kind {
        Kind::Mail => cards::mail(response, size, &dates, now.date(), stale),
        Kind::Agenda => cards::agenda(response, &calendars, size, &dates, now, stale),
    });
}

fn message(kind: Kind, text: &str) {
    send(kind, |_| cards::message(kind, text));
}

/// その種類のウィジェットすべてへ送る。前と同じ内容なら送らない。
fn send(kind: Kind, render: impl Fn(Size) -> Card) {
    let targets: Vec<(HSTRING, Card)> = lock()
        .widgets
        .iter()
        .filter(|(_, widget)| widget.kind == kind)
        .map(|(id, widget)| (id, widget, render(widget.size)))
        .filter(|(_, widget, card)| widget.shown.as_ref() != Some(card))
        .map(|(id, _, card)| (id.clone(), card))
        .collect();
    for (id, card) in targets {
        match submit(&id, &card) {
            Ok(()) => {
                log(&format!("{kind:?} を更新した"));
                if let Some(widget) = lock().widgets.get_mut(&id) {
                    widget.shown = Some(card);
                }
            }
            Err(error) => log(&format!("{kind:?} を更新できない: {error:?}")),
        }
    }
}

fn submit(id: &HSTRING, card: &Card) -> Result<()> {
    let options = WidgetUpdateRequestOptions::CreateInstance(id)?;
    options.SetTemplate(&HSTRING::from(card.template.as_str()))?;
    options.SetData(&HSTRING::from(card.data.as_str()))?;
    WidgetManager::GetDefault()?.UpdateWidget(&options)
}
