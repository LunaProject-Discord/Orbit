//! Orbit を OS の既定のメール・カレンダーアプリにする。
//!
//! - メールのリンク (mailto:) で起動されたら、メインウィンドウ (メール) を出し、新しいメールの作成画面を
//!   開くよう画面へ伝える。カレンダーのリンク (webcal: / webcals:) なら、カレンダーのウィンドウを出し、
//!   その URL の購読を始める画面を開くよう伝える。
//! - URL の届き方: Windows と Linux は起動の引数 (すでに起動していれば単一インスタンスのプラグインが
//!   引数をこちらへ渡す)、macOS は OS からの「URL を開く」(deep-link プラグインの on_open_url)。
//! - 画面がまだ聞き始めていないこと (起動直後) があるので、画面が take_pending_* で受け取りに来るまで
//!   覚えておく。イベントは「受け取りに来て」の合図 (apps/web の lib/default-apps.ts)。
//!
//! 既定のアプリとして OS に名乗り出るのは、インストーラー (Windows は windows/orbit.nsh と
//! windows/default-apps.wxs、macOS は Info.plist、Linux は linux/orbit.desktop)。
//! 既定にする操作 (make_default_app) は OS ごとに違う: Windows は設定画面を開いて利用者が選ぶ
//! (Windows 10 以降、アプリが自分で既定になることはできない)、macOS は OS の確認を出す、
//! Linux は xdg-mime で設定する。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::{AppHandle, Emitter, WebviewWindow};

use crate::launch::{self, OrbitApp, CALENDAR_WINDOW};
use crate::MAIN_WINDOW;

/// 新しいメールを書いてほしいときに画面へ送るイベント (apps/web の DESKTOP_DEFAULT_APPS.composeEvent)。
const COMPOSE_EVENT: &str = "desktop://compose-mailto";
/// カレンダーを購読してほしいときに画面へ送るイベント (apps/web の DESKTOP_DEFAULT_APPS.subscribeEvent)。
const SUBSCRIBE_EVENT: &str = "desktop://subscribe-calendar";
/// 画面が受け取りに来るのを待つ時間。ログインの前に届いたときも、ログインし終えるまで待てるよう長めにする。
const PENDING_TTL: Duration = Duration::from_secs(10 * 60);
/// 同じ URL が続けて届いたら 1 度だけ扱う (macOS で、起動時の URL と on_open_url の両方から届くことがある)。
const DUPLICATE_WINDOW: Duration = Duration::from_secs(2);
/// 長すぎる URL は受け付けない。
const MAX_URL_LEN: usize = 64 * 1024;
/// 預かる数の上限 (古いものから捨てる)。
const MAX_PENDING: usize = 16;

/// Windows の「既定のアプリ」に出す名前 (windows/orbit.nsh の RegisteredApplications と合わせる)。
#[cfg(windows)]
const REGISTERED_APP_NAME: &str = "Orbit";

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub(crate) enum LinkKind {
    Mailto,
    Webcal,
}

/// URL の種類 (メールのリンクか、カレンダーのリンクか)。どちらでもなければ None。
pub(crate) fn kind_of(url: &str) -> Option<LinkKind> {
    let head: String = url
        .trim_start()
        .chars()
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase();
    if head.starts_with("mailto:") {
        Some(LinkKind::Mailto)
    } else if head.starts_with("webcal:") || head.starts_with("webcals:") {
        Some(LinkKind::Webcal)
    } else {
        None
    }
}

struct Pending {
    mailto: Vec<(String, Instant)>,
    webcal: Vec<(String, Instant)>,
    /// 最後に受け付けた URL と時刻 (続けて届いた同じ URL を捨てるため)。
    last: Option<(String, Instant)>,
}

static PENDING: Mutex<Pending> = Mutex::new(Pending {
    mailto: Vec::new(),
    webcal: Vec::new(),
    last: None,
});

fn remember(pending: &mut Pending, kind: LinkKind, url: &str, now: Instant) -> bool {
    if let Some((last, at)) = &pending.last {
        if last == url && now.duration_since(*at) < DUPLICATE_WINDOW {
            return false;
        }
    }
    pending.last = Some((url.to_owned(), now));
    let list = match kind {
        LinkKind::Mailto => &mut pending.mailto,
        LinkKind::Webcal => &mut pending.webcal,
    };
    list.retain(|(_, at)| now.duration_since(*at) <= PENDING_TTL);
    if list.len() >= MAX_PENDING {
        list.remove(0);
    }
    list.push((url.to_owned(), now));
    true
}

fn take(list: &mut Vec<(String, Instant)>, now: Instant) -> Vec<String> {
    list.drain(..)
        .filter(|(_, at)| now.duration_since(*at) <= PENDING_TTL)
        .map(|(url, _)| url)
        .collect()
}

/// メールやカレンダーのリンクを受け取る。扱えたら true (ほかの URL なら false)。
pub(crate) fn handle_url(app: &AppHandle, url: &str) -> bool {
    let url = url.trim();
    let Some(kind) = kind_of(url) else {
        return false;
    };
    if url.len() > MAX_URL_LEN {
        return true;
    }
    let accepted = PENDING
        .lock()
        .map(|mut pending| remember(&mut pending, kind, url, Instant::now()))
        .unwrap_or(false);
    if !accepted {
        return true;
    }
    match kind {
        LinkKind::Mailto => {
            let label = launch::open_app(app, OrbitApp::Mail);
            let _ = app.emit_to(label, COMPOSE_EVENT, ());
        }
        LinkKind::Webcal => {
            let label = launch::open_app(app, OrbitApp::Calendar);
            let _ = app.emit_to(label, SUBSCRIBE_EVENT, ());
        }
    }
    true
}

/// 起動の引数の中のメールやカレンダーのリンクを受け取る (Windows と Linux)。1 つでも扱えたら true。
pub(crate) fn handle_args<I, S>(app: &AppHandle, args: I) -> bool
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut handled = false;
    // 先頭は実行ファイルの名前。
    for arg in args.into_iter().skip(1) {
        if handle_url(app, arg.as_ref()) {
            handled = true;
        }
    }
    handled
}

/// まだ受け取っていない mailto: の URL を受け取る (メインウィンドウだけ)。
#[tauri::command]
pub(crate) fn take_pending_mailto(window: WebviewWindow) -> Vec<String> {
    if window.label() != MAIN_WINDOW {
        return Vec::new();
    }
    PENDING
        .lock()
        .map(|mut pending| take(&mut pending.mailto, Instant::now()))
        .unwrap_or_default()
}

/// まだ受け取っていない webcal: の URL を受け取る (カレンダーのウィンドウだけ)。
#[tauri::command]
pub(crate) fn take_pending_webcal(window: WebviewWindow) -> Vec<String> {
    if window.label() != CALENDAR_WINDOW {
        return Vec::new();
    }
    PENDING
        .lock()
        .map(|mut pending| take(&mut pending.webcal, Instant::now()))
        .unwrap_or_default()
}

/// 既定のアプリかどうか (apps/web の lib/default-apps.ts の DefaultAppStatus)。
#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DefaultAppStatus {
    /// 既定にする方法: settings (OS の設定画面で選ぶ) / prompt (OS の確認が出る) / direct (その場で設定する)。
    method: &'static str,
    /// mailto: の既定が Orbit か。分からなければ None。
    mail: Option<bool>,
    /// webcal: の既定が Orbit か。扱わない、または分からなければ None。
    calendar: Option<bool>,
}

#[tauri::command]
pub(crate) fn default_app_status() -> DefaultAppStatus {
    platform::status()
}

/// 既定のアプリにする (Windows は設定画面を開き、macOS は OS の確認を出し、Linux はその場で設定する)。
/// 頼めたら true。
#[tauri::command]
pub(crate) fn make_default_app(app: AppHandle) -> bool {
    platform::make_default(&app)
}

#[cfg(windows)]
mod platform {
    use super::{DefaultAppStatus, REGISTERED_APP_NAME};
    use tauri::AppHandle;
    use tauri_plugin_opener::OpenerExt;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Foundation::ERROR_SUCCESS;
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    use windows::Win32::UI::Shell::{AssocQueryStringW, ASSOCF_IS_PROTOCOL, ASSOCSTR_EXECUTABLE};

    /// その URL のスキームを開くアプリが、いま動いている Orbit か。
    fn is_default(scheme: &str) -> Option<bool> {
        let exe = std::env::current_exe().ok()?;
        let mut buffer = vec![0u16; 1024];
        let mut length = buffer.len() as u32;
        let result = unsafe {
            AssocQueryStringW(
                ASSOCF_IS_PROTOCOL,
                ASSOCSTR_EXECUTABLE,
                &HSTRING::from(scheme),
                PCWSTR::null(),
                Some(PWSTR(buffer.as_mut_ptr())),
                &mut length,
            )
        };
        if result.is_err() {
            // 開くアプリが決まっていない。
            return Some(false);
        }
        let end = buffer.iter().position(|&c| c == 0).unwrap_or(buffer.len());
        let handler = String::from_utf16_lossy(&buffer[..end]);
        let same = |a: &std::path::Path, b: &std::path::Path| {
            let a = std::fs::canonicalize(a).unwrap_or_else(|_| a.to_path_buf());
            let b = std::fs::canonicalize(b).unwrap_or_else(|_| b.to_path_buf());
            a.to_string_lossy().to_lowercase() == b.to_string_lossy().to_lowercase()
        };
        Some(same(std::path::Path::new(&handler), &exe))
    }

    /// 利用者ごとに入れた (HKCU に登録した) か。NSIS は利用者ごと、MSI はパソコン全体に入れる。
    fn registered_for_user() -> bool {
        let status = unsafe {
            RegGetValueW(
                HKEY_CURRENT_USER,
                &HSTRING::from("Software\\RegisteredApplications"),
                &HSTRING::from(REGISTERED_APP_NAME),
                RRF_RT_REG_SZ,
                None,
                None,
                None,
            )
        };
        status == ERROR_SUCCESS
    }

    pub(super) fn status() -> DefaultAppStatus {
        DefaultAppStatus {
            method: "settings",
            mail: is_default("mailto"),
            calendar: is_default("webcal"),
        }
    }

    pub(super) fn make_default(app: &AppHandle) -> bool {
        // Windows 11 (2023 年 4 月の更新以降) は、Orbit の「既定のアプリ」のページを直接開く。
        // それより前の Windows では後ろの指定が無視され、「既定のアプリ」の最初のページが開く。
        let key = if registered_for_user() {
            "registeredAppUser"
        } else {
            "registeredAppMachine"
        };
        let uri = format!("ms-settings:defaultapps?{key}={REGISTERED_APP_NAME}");
        app.opener().open_url(uri, None::<&str>).is_ok()
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::DefaultAppStatus;
    use block2::RcBlock;
    use objc2_app_kit::NSWorkspace;
    use objc2_foundation::{NSBundle, NSError, NSString, NSURL};
    use tauri::AppHandle;

    fn path_of(url: &NSURL) -> Option<String> {
        url.path().map(|path| path.to_string())
    }

    /// その URL を開くアプリが、このアプリ (Orbit.app) か。
    fn is_default(sample: &str) -> Option<bool> {
        let url = NSURL::URLWithString(&NSString::from_str(sample))?;
        let workspace = NSWorkspace::sharedWorkspace();
        let Some(handler) = workspace.URLForApplicationToOpenURL(&url) else {
            return Some(false);
        };
        let own = NSBundle::mainBundle().bundleURL();
        Some(path_of(&handler)? == path_of(&own)?)
    }

    pub(super) fn status() -> DefaultAppStatus {
        DefaultAppStatus {
            method: "prompt",
            mail: is_default("mailto:someone@example.com"),
            calendar: None,
        }
    }

    pub(super) fn make_default(_app: &AppHandle) -> bool {
        // macOS 12 以降。OS が「既定のメールアプリを変えますか」と確かめる。
        let own = NSBundle::mainBundle().bundleURL();
        let workspace = NSWorkspace::sharedWorkspace();
        let done = RcBlock::new(|error: *mut NSError| {
            if !error.is_null() {
                eprintln!("既定のメールアプリにできませんでした");
            }
        });
        workspace.setDefaultApplicationAtURL_toOpenURLsWithScheme_completionHandler(
            &own,
            &NSString::from_str("mailto"),
            Some(&done),
        );
        true
    }
}

#[cfg(target_os = "linux")]
mod platform {
    use super::DefaultAppStatus;
    use std::process::Command;
    use tauri::AppHandle;
    use tauri_plugin_deep_link::DeepLinkExt;

    /// xdg-mime が答える既定のアプリが Orbit (Orbit.desktop か、プラグインが作る orbit-desktop-handler.desktop) か。
    fn is_default(scheme: &str) -> Option<bool> {
        let output = Command::new("xdg-mime")
            .args(["query", "default", &format!("x-scheme-handler/{scheme}")])
            .output()
            .ok()?;
        let answer = String::from_utf8_lossy(&output.stdout).to_lowercase();
        Some(answer.lines().next().unwrap_or("").contains("orbit"))
    }

    pub(super) fn status() -> DefaultAppStatus {
        DefaultAppStatus {
            method: "direct",
            mail: is_default("mailto"),
            calendar: is_default("webcal"),
        }
    }

    pub(super) fn make_default(app: &AppHandle) -> bool {
        // ~/.local/share/applications にこのアプリを開く .desktop を置き、xdg-mime で既定にする。
        let deep_link = app.deep_link();
        let mail = deep_link.register("mailto").is_ok();
        let calendar = deep_link.register("webcal").is_ok();
        mail && calendar
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn リンクの種類を見分ける() {
        assert_eq!(kind_of("mailto:a@example.com"), Some(LinkKind::Mailto));
        assert_eq!(kind_of("MAILTO:a@example.com"), Some(LinkKind::Mailto));
        assert_eq!(
            kind_of("webcal://example.com/a.ics"),
            Some(LinkKind::Webcal)
        );
        assert_eq!(
            kind_of("webcals://example.com/a.ics"),
            Some(LinkKind::Webcal)
        );
        assert_eq!(kind_of("https://example.com"), None);
        assert_eq!(kind_of("--app=mail"), None);
        assert_eq!(kind_of("jp.lunaproject.orbit.mail://oauth?code=x"), None);
        assert_eq!(kind_of("ま"), None);
    }

    #[test]
    fn 預かったリンクは_1_度だけ受け取る() {
        let mut pending = Pending {
            mailto: Vec::new(),
            webcal: Vec::new(),
            last: None,
        };
        let now = Instant::now();
        assert!(remember(
            &mut pending,
            LinkKind::Mailto,
            "mailto:a@example.com",
            now
        ));
        // 続けて届いた同じ URL は捨てる。
        assert!(!remember(
            &mut pending,
            LinkKind::Mailto,
            "mailto:a@example.com",
            now
        ));
        assert!(remember(
            &mut pending,
            LinkKind::Webcal,
            "webcal://example.com/a.ics",
            now
        ));
        assert_eq!(take(&mut pending.mailto, now), vec!["mailto:a@example.com"]);
        assert!(take(&mut pending.mailto, now).is_empty());

        // 古いものは捨てる。
        let later = now + PENDING_TTL + Duration::from_secs(1);
        assert!(take(&mut pending.webcal, later).is_empty());

        // 間を置いて届いた同じ URL は、もう一度受け付ける (同じあて先へ 2 通書くとき)。
        let again = now + DUPLICATE_WINDOW + Duration::from_secs(1);
        assert!(remember(
            &mut pending,
            LinkKind::Mailto,
            "mailto:a@example.com",
            again
        ));
    }

    #[test]
    fn 預かる数には上限がある() {
        let mut pending = Pending {
            mailto: Vec::new(),
            webcal: Vec::new(),
            last: None,
        };
        let now = Instant::now();
        for index in 0..(MAX_PENDING + 3) {
            remember(
                &mut pending,
                LinkKind::Mailto,
                &format!("mailto:{index}@example.com"),
                now,
            );
        }
        let taken = take(&mut pending.mailto, now);
        assert_eq!(taken.len(), MAX_PENDING);
        assert_eq!(taken[0], "mailto:3@example.com");
    }
}
