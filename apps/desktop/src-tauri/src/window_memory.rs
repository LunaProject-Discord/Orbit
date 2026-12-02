//! ウィンドウの位置と大きさを覚えておき、次に開くときに使う。
//!
//! - アプリのウィンドウ (メール = main、カレンダー、連絡先) は、ウィンドウの状態のプラグイン
//!   (tauri-plugin-window-state) が名前ごとに覚えて戻す。
//! - 追加で開くウィンドウ (別ウィンドウのメール、作成画面など) は、名前 (window-1 など) が開くたびに
//!   使い回されるので、名前ではなく種類 (メール・作成画面) ごとにここで覚える。どの番号で開いても、
//!   前回その種類のウィンドウを閉じたときの位置と大きさで開く。同じ位置に同じ種類のウィンドウが
//!   すでにあれば、少しずらして重ならないようにする。
//!
//! どちらも、動かしたり大きさを変えたりしてから少し経つと保存する (SAVE_DELAY)。終了するときだけ
//! 保存すると、Windows の更新 (インストーラーがアプリを終わらせる) や OS の終了、強制終了で失われるため。

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::utils::config::WindowConfig;
use tauri::{AppHandle, Manager, WebviewWindow};
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

use crate::EXTRA_WINDOW_PREFIX;

/// 追加のウィンドウの位置と大きさを置く、アプリの設定フォルダーのファイル。
const FILE: &str = "extra-windows.json";
/// 動かすのが止まってから保存するまでの時間。
const SAVE_DELAY: Duration = Duration::from_millis(800);
/// 同じ位置に同じ種類のウィンドウがあるときに、ずらす量 (論理ピクセル)。
const CASCADE: f64 = 32.0;
/// 小さすぎる大きさは覚えない (壊れた値で、つまめないほど小さく開かないように)。
const MIN_WIDTH: f64 = 320.0;
const MIN_HEIGHT: f64 = 240.0;

/// ウィンドウの位置と大きさ (論理ピクセル。位置は枠を含む左上、大きさは中身)。
#[derive(Clone, Copy, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Geometry {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
    pub maximized: bool,
}

impl Geometry {
    fn usable(&self) -> bool {
        [self.x, self.y, self.width, self.height]
            .iter()
            .all(|value| value.is_finite())
            && self.width >= MIN_WIDTH
            && self.height >= MIN_HEIGHT
    }
}

/// 種類 → 位置と大きさ。読み込む前は None。
static STORE: Mutex<Option<HashMap<String, Geometry>>> = Mutex::new(None);
/// 追加のウィンドウの名前 → 種類 (開いている間だけ)。
static KINDS: Mutex<Option<HashMap<String, String>>> = Mutex::new(None);
/// 保存を待っているか。
static SAVE_PENDING: AtomicBool = AtomicBool::new(false);
/// 最後に動かした (大きさを変えた) 時刻。
static LAST_CHANGE: Mutex<Option<Instant>> = Mutex::new(None);

/// 追加のウィンドウの種類。画面のパスの ?window= の値 (message / compose など)。
/// 無ければ "other"。
pub fn kind_of(path: &str) -> String {
    path.split_once('?')
        .and_then(|(_, query)| {
            query
                .split('&')
                .find_map(|pair| pair.strip_prefix("window="))
        })
        .filter(|value| {
            !value.is_empty()
                && value.len() <= 32
                && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
        })
        .unwrap_or("other")
        .to_owned()
}

pub fn is_extra_window(label: &str) -> bool {
    label.starts_with(EXTRA_WINDOW_PREFIX)
}

fn file_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

fn parse(text: &[u8]) -> HashMap<String, Geometry> {
    serde_json::from_slice::<HashMap<String, Geometry>>(text)
        .unwrap_or_default()
        .into_iter()
        .filter(|(_, geometry)| geometry.usable())
        .collect()
}

fn with_store<T>(app: &AppHandle, f: impl FnOnce(&mut HashMap<String, Geometry>) -> T) -> T {
    let mut store = STORE.lock().unwrap_or_else(|error| error.into_inner());
    let store = store.get_or_insert_with(|| {
        file_path(app)
            .and_then(|path| fs::read(path).ok())
            .map(|text| parse(&text))
            .unwrap_or_default()
    });
    f(store)
}

/// 位置 (x, y) が、いまつながっているどれかの画面の中にあるか。
/// 外していた画面に残ったウィンドウを、見えない場所に開かないために確かめる。
fn on_screen(app: &AppHandle, geometry: &Geometry) -> bool {
    let Ok(monitors) = app.available_monitors() else {
        return true;
    };
    if monitors.is_empty() {
        return true;
    }
    // タイトルバーのあたり (左上から少し内側) が見えていれば、つまんで動かせる。
    let (px, py) = (geometry.x + 48.0, geometry.y + 16.0);
    monitors.iter().any(|monitor| {
        let scale = monitor.scale_factor();
        let position = monitor.position().to_logical::<f64>(scale);
        let size = monitor.size().to_logical::<f64>(scale);
        px >= position.x
            && py >= position.y
            && px < position.x + size.width
            && py < position.y + size.height
    })
}

/// 開いている同じ種類のウィンドウと位置が重なるなら、重ならないところまでずらす。
fn cascade(geometry: Geometry, taken: &[(f64, f64)]) -> Geometry {
    let mut next = geometry;
    for _ in 0..12 {
        let overlaps = taken
            .iter()
            .any(|(x, y)| (x - next.x).abs() < 4.0 && (y - next.y).abs() < 4.0);
        if !overlaps {
            break;
        }
        next.x += CASCADE;
        next.y += CASCADE;
    }
    next
}

fn logical_geometry(window: &WebviewWindow) -> Option<Geometry> {
    let scale = window.scale_factor().ok()?;
    let position = window.outer_position().ok()?.to_logical::<f64>(scale);
    let size = window.inner_size().ok()?.to_logical::<f64>(scale);
    Some(Geometry {
        x: position.x,
        y: position.y,
        width: size.width,
        height: size.height,
        maximized: window.is_maximized().unwrap_or(false),
    })
}

/// 追加のウィンドウを作る前に、その種類の前回の位置と大きさを設定に入れる。
/// geometry を渡したとき (再起動の前のウィンドウを戻すとき) は、そちらを使う。
pub fn apply(app: &AppHandle, config: &mut WindowConfig, kind: &str, geometry: Option<Geometry>) {
    let saved = geometry
        .filter(Geometry::usable)
        .or_else(|| with_store(app, |store| store.get(kind).copied()));
    let Some(saved) = saved else {
        return;
    };
    config.width = saved.width.max(config.min_width.unwrap_or(0.0));
    config.height = saved.height.max(config.min_height.unwrap_or(0.0));
    config.maximized = saved.maximized;
    if on_screen(app, &saved) {
        let taken: Vec<(f64, f64)> = if geometry.is_some() {
            Vec::new()
        } else {
            // 名前の一覧だけ写してから位置を読む (位置を読む間、ほかの処理を止めないように)。
            let labels: Vec<String> = KINDS
                .lock()
                .unwrap_or_else(|error| error.into_inner())
                .as_ref()
                .map(|kinds| {
                    kinds
                        .iter()
                        .filter(|(_, other)| other.as_str() == kind)
                        .map(|(label, _)| label.clone())
                        .collect()
                })
                .unwrap_or_default();
            labels
                .iter()
                .filter_map(|label| app.get_webview_window(label))
                .filter_map(|window| logical_geometry(&window))
                .map(|other| (other.x, other.y))
                .collect()
        };
        let placed = cascade(saved, &taken);
        config.x = Some(placed.x);
        config.y = Some(placed.y);
        config.center = false;
    }
}

/// 追加のウィンドウを作ったら呼ぶ。動かしたり閉じたりしたら、その種類の位置と大きさとして覚える。
pub fn track(app: &AppHandle, window: &WebviewWindow, kind: &str) {
    {
        let mut kinds = KINDS.lock().unwrap_or_else(|error| error.into_inner());
        kinds
            .get_or_insert_with(HashMap::new)
            .insert(window.label().to_owned(), kind.to_owned());
    }
    let app = app.clone();
    let handle = window.clone();
    let kind = kind.to_owned();
    window.on_window_event(move |event| match event {
        tauri::WindowEvent::Moved(_)
        | tauri::WindowEvent::Resized(_)
        | tauri::WindowEvent::CloseRequested { .. } => {
            remember(&app, &handle, &kind);
        }
        tauri::WindowEvent::Destroyed => {
            if let Ok(mut kinds) = KINDS.lock() {
                if let Some(kinds) = kinds.as_mut() {
                    kinds.remove(handle.label());
                }
            }
            schedule_save(&app);
        }
        _ => {}
    });
}

/// いまの位置と大きさを、その種類のものとして覚える (保存は少し後)。
fn remember(app: &AppHandle, window: &WebviewWindow, kind: &str) {
    if window.is_minimized().unwrap_or(false) || !window.is_visible().unwrap_or(true) {
        return;
    }
    let Some(current) = logical_geometry(window) else {
        return;
    };
    with_store(app, |store| {
        let next = if current.maximized {
            // 最大化している間の大きさは覚えず、元に戻したときの大きさを残す。
            match store.get(kind) {
                Some(previous) => Geometry {
                    maximized: true,
                    ..*previous
                },
                None => return,
            }
        } else {
            current
        };
        if next.usable() {
            store.insert(kind.to_owned(), next);
        }
    });
    schedule_save(app);
}

/// 動かすのが止まって SAVE_DELAY 経ったら、追加のウィンドウとアプリのウィンドウの位置と大きさを保存する。
/// ドラッグの間に何度も呼ばれても、保存は 1 度だけ行う。
pub fn schedule_save(app: &AppHandle) {
    if let Ok(mut last) = LAST_CHANGE.lock() {
        *last = Some(Instant::now());
    }
    if SAVE_PENDING.swap(true, Ordering::SeqCst) {
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(SAVE_DELAY);
            let quiet = LAST_CHANGE
                .lock()
                .ok()
                .and_then(|last| *last)
                .map_or(true, |last| last.elapsed() >= SAVE_DELAY);
            if quiet {
                break;
            }
        }
        SAVE_PENDING.store(false, Ordering::SeqCst);
        save_now(&app);
    });
}

/// すぐに保存する。メインスレッドでは呼ばない (保存はメインスレッドで行い、終わるのを待つ)。
///
/// ウィンドウの状態のプラグインは、保存の間その一覧を握ったままウィンドウの位置を読む。ほかのスレッドで
/// 保存すると、位置を読むのにメインスレッドを待ち、メインスレッドはウィンドウを動かしたときの処理で
/// その一覧を待って、互いに止まることがある。メインスレッドで保存すれば位置はその場で読める。
pub fn save_now(app: &AppHandle) {
    let (done, wait) = std::sync::mpsc::channel();
    let handle = app.clone();
    let sent = app.run_on_main_thread(move || {
        save_on_main_thread(&handle);
        let _ = done.send(());
    });
    if sent.is_ok() {
        let _ = wait.recv_timeout(Duration::from_secs(3));
    }
}

fn save_on_main_thread(app: &AppHandle) {
    if let Err(error) = app.save_window_state(StateFlags::all()) {
        eprintln!("ウィンドウの位置と大きさを保存できませんでした: {error}");
    }
    let Some(path) = file_path(app) else {
        return;
    };
    let text = with_store(app, |store| serde_json::to_vec(store));
    let Ok(text) = text else {
        return;
    };
    if let Some(dir) = path.parent() {
        let _ = fs::create_dir_all(dir);
    }
    if let Err(error) = fs::write(path, text) {
        eprintln!("ウィンドウの位置と大きさを保存できませんでした: {error}");
    }
}

/// いま開いている追加のウィンドウの位置と大きさ (再起動の前に書き残す)。
pub fn current(window: &WebviewWindow) -> Option<Geometry> {
    logical_geometry(window).filter(Geometry::usable)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn geometry(x: f64, y: f64) -> Geometry {
        Geometry {
            x,
            y,
            width: 1000.0,
            height: 720.0,
            maximized: false,
        }
    }

    #[test]
    fn 種類は画面のパスの_window_の値() {
        assert_eq!(
            kind_of("/mail/compose/new?window=compose&fresh=1"),
            "compose"
        );
        assert_eq!(
            kind_of("/mail/accounts/a/messages/b?x=1&window=message"),
            "message"
        );
        assert_eq!(kind_of("/mail/accounts/a"), "other");
        assert_eq!(kind_of("/mail?window="), "other");
        assert_eq!(kind_of("/mail?window=a%2Fb"), "other");
    }

    #[test]
    fn 同じ位置に開いているときはずらす() {
        let base = geometry(100.0, 80.0);
        assert_eq!(cascade(base, &[]), base);
        assert_eq!(cascade(base, &[(500.0, 500.0)]), base);
        let moved = cascade(base, &[(100.0, 80.0), (132.0, 112.0)]);
        assert_eq!((moved.x, moved.y), (164.0, 144.0));
        assert_eq!((moved.width, moved.height), (1000.0, 720.0));
    }

    #[test]
    fn 壊れた値と小さすぎる大きさは読まない() {
        let text = br#"{
            "message": { "x": 10, "y": 20, "width": 900, "height": 600, "maximized": false },
            "compose": { "x": 10, "y": 20, "width": 10, "height": 10, "maximized": false },
            "other": "?"
        }"#;
        // 1 つでも形が違えば、全部読まない (既定の大きさで開くだけ)。
        assert!(parse(text).is_empty());
        let text = br#"{
            "message": { "x": 10, "y": 20, "width": 900, "height": 600, "maximized": true },
            "compose": { "x": 10, "y": 20, "width": 10, "height": 10, "maximized": false }
        }"#;
        let store = parse(text);
        assert_eq!(store.len(), 1);
        assert!(store["message"].maximized);
    }
}
