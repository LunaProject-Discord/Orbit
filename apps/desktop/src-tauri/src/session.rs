//! 更新のための再起動で、開いていたウィンドウを元どおりに戻す。
//!
//! アプリ本体の更新 (src/updater.rs) と画面の更新 (src/web_bundle.rs) は、入れ替えのためにアプリを
//! 再起動する (Windows は本体のインストーラーが動いたあと起動し直す)。そのままでは、起動し直したときに
//! メールのウィンドウだけが最初の画面で開き、カレンダーや別ウィンドウのメール・作成画面は消えてしまう。
//!
//! そこで再起動の前に:
//! 1. 全部の画面へ BEFORE_RESTART_EVENT を送り、書きかけの下書きなどを保存してもらう。
//!    画面は保存し終えると restart_prepared で、いま開いている画面のパスを返す
//!    (apps/web の lib/desktop/restart.ts)。返事が無い画面 (古い画面など) は PREPARE_TIMEOUT まで待つ。
//! 2. 各ウィンドウの位置・大きさ・最大化をウィンドウの状態のプラグインに保存させる
//!    (起動し直してから同じ名前のウィンドウを作ると、プラグインがそれを戻す)。
//! 3. 開いていたウィンドウの名前・画面のパス・見えていたか・前面だったかを SESSION_FILE に書く。
//!
//! 次に起動したとき、SESSION_FILE があれば (SESSION_TTL より新しければ) そのとおりにウィンドウを作り、
//! ファイルは消す (再起動のときだけ使い、ふだんの起動では使わない)。

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::{Condvar, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, Url, WebviewWindow};

use crate::launch::{OrbitApp, CALENDAR_WINDOW};
use crate::window_memory::{self, Geometry};
use crate::{create_window, is_app_path, is_app_url, EXTRA_WINDOW_PREFIX, MAIN_WINDOW};

/// 再起動の前に画面へ送るイベント (apps/web の lib/desktop/restart.ts と合わせる)。
pub const BEFORE_RESTART_EVENT: &str = "desktop://before-restart";
/// アプリのデータのフォルダーに置く、再起動の前のウィンドウの一覧。
const SESSION_FILE: &str = "restart-session.json";
/// 画面が下書きの保存などを終えるのを待つ時間 (画面の側は、これより短く切り上げる)。
const PREPARE_TIMEOUT: Duration = Duration::from_secs(5);
/// これより古い一覧は使わない (Windows のインストーラーが終わるまでの時間を見込む)。
/// 再起動に失敗して、ずっと後の起動で昔のウィンドウが開くのを防ぐ。
const SESSION_TTL: Duration = Duration::from_secs(30 * 60);

/// 開いていたウィンドウ 1 つ分。
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SavedWindow {
    /// ウィンドウの名前 (main、calendar、window-1 など)。
    pub label: String,
    /// 開いていた画面のパス (? 以降を含む)。分からなければ None (そのアプリの最初の画面)。
    pub path: Option<String>,
    /// 見えていたか (トレイに入れて隠していたメールのウィンドウは false)。
    pub visible: bool,
    /// 前面にあったか。
    pub focused: bool,
    /// 追加のウィンドウの位置と大きさ (アプリのウィンドウはウィンドウの状態のプラグインが戻す)。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub geometry: Option<Geometry>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Session {
    /// 保存した時刻 (UNIX 時間のミリ秒)。
    pub saved_at: u64,
    pub windows: Vec<SavedWindow>,
    /// 保存したときのアプリの起動の引数 (実行ファイルの名前を除く)。
    /// 再起動 (Tauri の restart、Windows のインストーラーの起動し直し) では、最初に起動したときの
    /// 引数 (Orbit Calendar のショートカットの --app=calendar など) がそのまま渡される。
    /// 同じ引数なら新しく頼まれたものではないので、閉じていたウィンドウを開かない。
    /// 前の版 (0.4.0) が書いたものには無い (None)。
    #[serde(default)]
    pub args: Option<Vec<String>>,
}

/// いまのアプリの起動の引数 (実行ファイルの名前を除く)。
pub fn launch_args() -> Vec<String> {
    std::env::args().skip(1).collect()
}

impl Session {
    /// 起動の引数が、再起動の前から引き継いだものではなく、新しく頼まれたものか。
    /// 引数を書いていない前の版のものは、再起動から引き継いだものとみなす (この一覧は更新のための
    /// 再起動でだけ書かれるので、新しく頼まれたことはまず無い)。
    pub fn requested_anew(&self, args: &[String]) -> bool {
        self.args.as_deref().is_some_and(|saved| saved != args)
    }
}

/// 画面からの返事 (ウィンドウの名前 → 開いている画面のパス)。準備していないときは None。
struct Replies {
    paths: Mutex<Option<HashMap<String, Option<String>>>>,
    changed: Condvar,
}

static REPLIES: Replies = Replies {
    paths: Mutex::new(None),
    changed: Condvar::new(),
};

/// 同時に 2 度準備しないための印 (「更新して再起動」を続けて押したときなど)。
static PREPARING: Mutex<()> = Mutex::new(());

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as u64)
        .unwrap_or(0)
}

fn session_path(app: &AppHandle) -> Option<PathBuf> {
    app.path()
        .app_data_dir()
        .ok()
        .map(|dir| dir.join(SESSION_FILE))
}

/// 戻すウィンドウかどうか (アプリのウィンドウと、追加で開いたウィンドウ)。
fn restorable_label(label: &str) -> bool {
    OrbitApp::from_window_label(label).is_some()
        || label
            .strip_prefix(EXTRA_WINDOW_PREFIX)
            .and_then(|index| index.parse::<usize>().ok())
            .is_some_and(|index| (1..=crate::MAX_EXTRA_WINDOWS).contains(&index))
}

/// 並べる順番。メール (メイン)、カレンダー、連絡先、追加のウィンドウ (番号順)。
fn label_order(label: &str) -> (usize, usize) {
    match label {
        MAIN_WINDOW => (0, 0),
        CALENDAR_WINDOW => (1, 0),
        _ => match label
            .strip_prefix(EXTRA_WINDOW_PREFIX)
            .and_then(|index| index.parse::<usize>().ok())
        {
            Some(index) => (3, index),
            None => (2, 0),
        },
    }
}

/// アプリの画面の URL から、パスと ? 以降を取り出す。アプリの画面でなければ None。
pub(crate) fn path_of(url: &Url) -> Option<String> {
    if !is_app_url(url) || !matches!(url.scheme(), "tauri" | "http" | "https") {
        return None;
    }
    let path = match url.query() {
        Some(query) if !query.is_empty() => format!("{}?{query}", url.path()),
        _ => url.path().to_owned(),
    };
    Some(path).filter(|path| is_app_path(path))
}

/// 画面が下書きの保存などを終えたことを伝える (path はいま開いている画面のパス)。
/// 再起動の準備をしていないときに呼ばれても何もしない。
#[tauri::command]
pub fn restart_prepared(window: WebviewWindow, path: Option<String>) -> bool {
    let path = path.filter(|path| is_app_path(path));
    let Ok(mut replies) = REPLIES.paths.lock() else {
        return false;
    };
    let Some(replies) = replies.as_mut() else {
        return false;
    };
    replies.insert(window.label().to_owned(), path);
    REPLIES.changed.notify_all();
    true
}

/// 再起動の前に、画面に保存してもらい、開いているウィンドウを書き残す。
/// 画面の返事を待つので、メインスレッド (画面からの返事を受け取るスレッド) では呼ばない。
/// async のコマンドからは prepare_restart_async を使う。
pub fn prepare_restart(app: &AppHandle) {
    let _preparing = PREPARING.lock().unwrap_or_else(|error| error.into_inner());
    let windows: Vec<(String, WebviewWindow)> = app
        .webview_windows()
        .into_iter()
        .filter(|(label, _)| restorable_label(label))
        .collect();

    // 1. 画面に知らせて、返事を待つ。
    if let Ok(mut replies) = REPLIES.paths.lock() {
        *replies = Some(HashMap::new());
    }
    for (label, _) in &windows {
        let _ = app.emit_to(label.as_str(), BEFORE_RESTART_EVENT, ());
    }
    let deadline = Instant::now() + PREPARE_TIMEOUT;
    let replies = {
        let mut guard = REPLIES
            .paths
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        loop {
            let all = guard.as_ref().is_some_and(|replies| {
                windows.iter().all(|(label, _)| replies.contains_key(label))
            });
            let now = Instant::now();
            if all || now >= deadline {
                break;
            }
            guard = REPLIES
                .changed
                .wait_timeout(guard, deadline - now)
                .unwrap_or_else(|error| error.into_inner())
                .0;
        }
        guard.take().unwrap_or_default()
    };

    // 2. 位置・大きさ・最大化は、ウィンドウの状態のプラグインに保存させる。
    crate::window_memory::save_now(app);

    // 3. 開いていたウィンドウを書き残す。
    let mut saved: Vec<SavedWindow> = windows
        .iter()
        .map(|(label, window)| SavedWindow {
            label: label.clone(),
            // 画面が返したパスを優先する (返事が無ければ、WebView がいま表示している URL)。
            path: replies
                .get(label)
                .cloned()
                .flatten()
                .or_else(|| window.url().ok().as_ref().and_then(path_of)),
            visible: window.is_visible().unwrap_or(true),
            focused: window.is_focused().unwrap_or(false),
            geometry: window_memory::is_extra_window(label)
                .then(|| window_memory::current(window))
                .flatten(),
        })
        .collect();
    saved.sort_by_key(|window| label_order(&window.label));
    let session = Session {
        saved_at: now_ms(),
        windows: saved,
        args: Some(launch_args()),
    };
    if let Err(error) = write(app, &session) {
        eprintln!("再起動の前のウィンドウを保存できませんでした: {error}");
    }
}

/// prepare_restart を、待っても止まらないスレッドで行う (async のコマンドから呼ぶ)。
pub async fn prepare_restart_async(app: &AppHandle) {
    let handle = app.clone();
    let _ = tauri::async_runtime::spawn_blocking(move || prepare_restart(&handle)).await;
}

fn write(app: &AppHandle, session: &Session) -> Result<(), String> {
    let path = session_path(app).ok_or("保存先が分かりません。")?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|error| error.to_string())?;
    }
    let text = serde_json::to_vec(session).map_err(|error| error.to_string())?;
    fs::write(path, text).map_err(|error| error.to_string())
}

/// 書き残したウィンドウを消す (再起動をやめたとき。更新を入れられなかったなど)。
pub fn discard(app: &AppHandle) {
    if let Some(path) = session_path(app) {
        let _ = fs::remove_file(path);
    }
}

/// 読んだ一覧を、使ってよい形に整える。古いもの、知らないウィンドウ、開けないパスは捨てる。
fn sanitize(session: Session, now: u64) -> Option<Session> {
    let age = now.saturating_sub(session.saved_at);
    if session.saved_at > now || age > SESSION_TTL.as_millis() as u64 {
        return None;
    }
    let mut seen = std::collections::HashSet::new();
    let windows: Vec<SavedWindow> = session
        .windows
        .into_iter()
        .filter(|window| restorable_label(&window.label))
        // 連絡先のウィンドウはまだ無い。
        .filter(|window| window.label != crate::launch::CONTACTS_WINDOW)
        .filter(|window| seen.insert(window.label.clone()))
        .map(|window| SavedWindow {
            path: window.path.filter(|path| is_app_path(path)),
            ..window
        })
        // 追加のウィンドウは、開いていた画面が分からなければ戻さない。
        .filter(|window| !window.label.starts_with(EXTRA_WINDOW_PREFIX) || window.path.is_some())
        .collect();
    if windows.is_empty() {
        return None;
    }
    Some(Session {
        saved_at: session.saved_at,
        windows,
        args: session.args,
    })
}

/// 再起動の前に書き残したウィンドウを読む (1 度だけ。読んだらファイルは消す)。
pub fn take(app: &AppHandle) -> Option<Session> {
    let path = session_path(app)?;
    let text = fs::read(&path).ok()?;
    let _ = fs::remove_file(&path);
    let session: Session = serde_json::from_slice(&text).ok()?;
    sanitize(session, now_ms())
}

/// カレンダーの画面のパス (/calendar、/calendar/…、/calendar?…) かどうか。
fn is_calendar_path(path: &str) -> bool {
    let calendar = OrbitApp::Calendar.path();
    path.strip_prefix(calendar)
        .is_some_and(|rest| rest.is_empty() || rest.starts_with('/') || rest.starts_with('?'))
}

/// 書き残したウィンドウを作り直す。メールのウィンドウ (メイン) は、一覧に無くても必ず作る
/// (新着メールと予定の通知を受け持つため。そのときは隠しておく)。
/// どのウィンドウも見えていなかったとき (トレイから終了して更新したなど) は、メールのウィンドウを出す。
pub fn restore(app: &AppHandle, session: &Session) -> tauri::Result<()> {
    let any_visible = session.windows.iter().any(|window| window.visible);
    let main = session
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW);
    let main_visible = main.map_or(!any_visible, |window| window.visible || !any_visible);
    let window = create_window(
        app,
        MAIN_WINDOW,
        // メインウィンドウはメール。カレンダーの画面を書き残していても、メールから始める。
        main.and_then(|window| window.path.as_deref())
            .filter(|path| !is_calendar_path(path)),
        false,
        OrbitApp::Mail,
        main_visible,
        None,
    )?;
    if !main_visible {
        // 位置と大きさを戻すときに、表示の状態まで戻されることがあるので、改めて隠す。
        window.hide()?;
    }

    for saved in session
        .windows
        .iter()
        .filter(|window| window.label != MAIN_WINDOW)
    {
        let (popup, product) = if saved.label == CALENDAR_WINDOW {
            (false, OrbitApp::Calendar)
        } else {
            (true, OrbitApp::Mail)
        };
        // カレンダーのウィンドウはカレンダーだけを出す (以前の版で、メールの通知を押すと
        // カレンダーのウィンドウもメールへ移っていた。そのときの画面を書き残していることがある)。
        let path = saved
            .path
            .as_deref()
            .filter(|path| popup || is_calendar_path(path))
            .or_else(|| (!popup).then(|| product.path()));
        match create_window(
            app,
            &saved.label,
            path,
            popup,
            product,
            saved.visible,
            saved.geometry,
        ) {
            Ok(window) => {
                if !saved.visible {
                    let _ = window.hide();
                }
            }
            Err(error) => eprintln!("{} のウィンドウを戻せませんでした: {error}", saved.label),
        }
    }

    // 前面にあったウィンドウを、もう一度前面に出す。
    let focused = session
        .windows
        .iter()
        .find(|window| window.focused && window.visible)
        .map(|window| window.label.as_str());
    if let Some(window) = focused.and_then(|label| app.get_webview_window(label)) {
        let _ = window.set_focus();
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn window(label: &str, path: Option<&str>, visible: bool) -> SavedWindow {
        SavedWindow {
            label: label.into(),
            path: path.map(str::to_owned),
            visible,
            focused: false,
            geometry: None,
        }
    }

    #[test]
    fn 戻すのはアプリのウィンドウと追加のウィンドウだけ() {
        assert!(restorable_label("main"));
        assert!(restorable_label("calendar"));
        assert!(restorable_label("window-1"));
        assert!(restorable_label("window-16"));
        assert!(!restorable_label("window-17"));
        assert!(!restorable_label("window-0"));
        assert!(!restorable_label("window-x"));
        assert!(!restorable_label("devtools"));
    }

    #[test]
    fn パスはアプリの画面の_url_からだけ取り出す() {
        let url = |value: &str| Url::parse(value).unwrap();
        assert_eq!(
            path_of(&url("tauri://localhost/mail/compose/abc?window=compose")).as_deref(),
            Some("/mail/compose/abc?window=compose")
        );
        assert_eq!(
            path_of(&url("http://tauri.localhost/calendar")).as_deref(),
            Some("/calendar")
        );
        assert_eq!(path_of(&url("https://example.com/mail")), None);
        assert_eq!(path_of(&url("about:blank")), None);
    }

    #[test]
    fn 古い一覧と知らないウィンドウは使わない() {
        let now = 10_000_000;
        let session = Session {
            args: None,
            saved_at: now - 1_000,
            windows: vec![
                window("window-2", Some("/mail/compose/abc?window=compose"), true),
                window("main", Some("/mail/accounts/x"), false),
                window("devtools", Some("/"), true),
                window("window-3", None, true),
                window("window-4", Some("https://example.com/"), true),
                window("main", Some("/mail"), true),
                window("calendar", Some("/../secret"), true),
            ],
        };
        let sanitized = sanitize(session.clone(), now).unwrap();
        assert_eq!(
            sanitized.windows,
            vec![
                window("window-2", Some("/mail/compose/abc?window=compose"), true),
                window("main", Some("/mail/accounts/x"), false),
                window("calendar", None, true),
            ]
        );

        let old = Session {
            saved_at: now - SESSION_TTL.as_millis() as u64 - 1,
            ..session.clone()
        };
        assert_eq!(sanitize(old, now), None);
        // 時計が戻ったなど、未来の時刻のものも使わない。
        let future = Session {
            saved_at: now + 1,
            ..session
        };
        assert_eq!(sanitize(future, now), None);
    }

    #[test]
    fn 並びはメール_カレンダー_追加のウィンドウの順() {
        let mut labels = vec!["window-10", "calendar", "window-2", "main"];
        labels.sort_by_key(|label| label_order(label));
        assert_eq!(labels, vec!["main", "calendar", "window-2", "window-10"]);
    }

    #[test]
    fn 保存する形() {
        let session = Session {
            args: Some(vec!["--app=calendar".into()]),
            saved_at: 5,
            windows: vec![SavedWindow {
                label: "main".into(),
                path: Some("/mail".into()),
                visible: true,
                focused: true,
                geometry: None,
            }],
        };
        let json = serde_json::to_value(&session).unwrap();
        assert_eq!(
            json,
            serde_json::json!({
                "savedAt": 5,
                "windows": [{ "label": "main", "path": "/mail", "visible": true, "focused": true }],
                "args": ["--app=calendar"]
            })
        );
        assert_eq!(serde_json::from_value::<Session>(json).unwrap(), session);
    }

    #[test]
    fn calendar_paths() {
        assert!(is_calendar_path("/calendar"));
        assert!(is_calendar_path("/calendar/week"));
        assert!(is_calendar_path("/calendar?date=2026-12-02"));
        assert!(!is_calendar_path("/calendars"));
        assert!(!is_calendar_path("/mail/messages/abc"));
        assert!(!is_calendar_path("/settings/common/about"));
    }

    #[test]
    fn 再起動の前から引き継いだ引数では閉じたウィンドウを開かない() {
        let session = Session {
            saved_at: 5,
            windows: Vec::new(),
            args: Some(vec!["--app=calendar".into()]),
        };
        assert!(!session.requested_anew(&["--app=calendar".into()]));
        assert!(session.requested_anew(&[]));
        assert!(session.requested_anew(&["--app=mail".into()]));
        // 前の版 (0.4.0) が書いた、引数を持たないものは、再起動から引き継いだものとみなす。
        let old: Session =
            serde_json::from_value(serde_json::json!({ "savedAt": 5, "windows": [] })).unwrap();
        assert_eq!(old.args, None);
        assert!(!old.requested_anew(&["--app=calendar".into()]));
    }
}
