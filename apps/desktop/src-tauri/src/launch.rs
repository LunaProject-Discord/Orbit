//! ショートカットからの起動と、アプリ (Mail / Calendar / Contacts) のウィンドウ。
//! デスクトップ版は「Orbit」という 1 つのアプリで、Orbit Mail / Calendar / Contacts のショートカットは
//! どれも同じ実行ファイルを `--app=<名前>` 付きで起動する (Windows のインストーラーが作るショートカット、
//! Linux の .desktop の「アクション」)。すでに起動していれば、単一インスタンスのプラグインが
//! 引数をこちらへ渡すので、そのアプリのウィンドウを前に出す。
//!
//! アプリごとにウィンドウを分ける。メールはメインウィンドウ (main、トレイに残る)、カレンダーと
//! 連絡先はそれぞれ専用のウィンドウ (calendar / contacts) で、画面のアプリの切り替え (open_app) も
//! ここを通る。そのアプリのウィンドウがすでにあれば前に出し、無ければ新しく開く。
//!
//! 予定の通知を押したときも、ここ (open_event) を通ってカレンダーのウィンドウを出す。

use std::sync::Mutex;
use std::time::{Duration, Instant};

use tauri::{AppHandle, Emitter, Manager, Url, WebviewWindow};

use crate::reminder_xml::{self, OpenEventTarget};
use crate::{
    create_app_window, default_apps, is_message_id, show_main_window, APP_URL_SCHEME, MAIN_WINDOW,
};

/// 予定を開いてほしいときに画面へ送るイベント (apps/web の DESKTOP_CALENDAR_EVENTS.openEvent)。
pub(crate) const OPEN_EVENT_EVENT: &str = "desktop://open-event";
/// 予定の作成や日付など、予定のほかの所を開いてほしいときの合図 (apps/web の lib/desktop/reminders.ts)。
const OPEN_CALENDAR_URL_EVENT: &str = "desktop://open-calendar-url";
/// メールを開いてほしいときの合図 (apps/web の lib/desktop/app.ts の MESSAGE_REQUESTED_EVENT)。
const MESSAGE_REQUESTED_EVENT: &str = "desktop://message-requested";
/// 画面が受け取りに来るのを待つ時間。アプリの起動直後は、画面がイベントを聞き始める前に届くことがある。
const PENDING_OPEN_EVENT_TTL: Duration = Duration::from_secs(120);

/// まだ画面が受け取っていない「予定を開いてほしい」(ウィンドウの名前、開く予定、届いた時刻)。
static PENDING_OPEN_EVENT: Mutex<Option<(&'static str, OpenEventTarget, Instant)>> =
    Mutex::new(None);

/// まだ画面が受け取っていない、カレンダーで開く URL とメールの ID。
static PENDING_CALENDAR_URL: Mutex<Option<(&'static str, String, Instant)>> = Mutex::new(None);
static PENDING_OPEN_MESSAGE: Mutex<Option<(&'static str, String, Instant)>> = Mutex::new(None);

/// Orbit のアプリ。名前はショートカットの引数 (`--app=mail`) と同じ。
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum OrbitApp {
    Mail,
    Calendar,
    Contacts,
}

impl OrbitApp {
    pub(crate) fn parse(value: &str) -> Option<OrbitApp> {
        match value.trim().to_ascii_lowercase().as_str() {
            "mail" => Some(OrbitApp::Mail),
            "calendar" => Some(OrbitApp::Calendar),
            "contacts" => Some(OrbitApp::Contacts),
            _ => None,
        }
    }

    /// このアプリの画面を出すウィンドウの名前。メールはメインウィンドウ。
    pub(crate) fn window_label(self) -> &'static str {
        match self {
            OrbitApp::Mail => MAIN_WINDOW,
            OrbitApp::Calendar => CALENDAR_WINDOW,
            OrbitApp::Contacts => CONTACTS_WINDOW,
        }
    }

    /// 開いたときに出す画面のパス (apps/web の MAIL_PATH / CALENDAR_PATH)。
    pub(crate) fn path(self) -> &'static str {
        match self {
            OrbitApp::Mail => "/mail",
            OrbitApp::Calendar => "/calendar",
            OrbitApp::Contacts => "/contacts",
        }
    }

    /// ウィンドウの名前から、そのウィンドウのアプリを求める (アプリのウィンドウでなければ None)。
    pub(crate) fn from_window_label(label: &str) -> Option<OrbitApp> {
        match label {
            MAIN_WINDOW => Some(OrbitApp::Mail),
            CALENDAR_WINDOW => Some(OrbitApp::Calendar),
            CONTACTS_WINDOW => Some(OrbitApp::Contacts),
            _ => None,
        }
    }
}

/// カレンダーのウィンドウの名前。capabilities/default.json と合わせる。
pub(crate) const CALENDAR_WINDOW: &str = "calendar";
/// 連絡先のウィンドウの名前 (連絡先ができたら使う)。capabilities/default.json と合わせる。
pub(crate) const CONTACTS_WINDOW: &str = "contacts";

/// 起動の引数から、開くアプリを読む (`--app=mail` と `--app mail` の両方を受け付ける)。
/// 指定が無い、または知らない名前なら None。
pub fn requested_app<I, S>(args: I) -> Option<OrbitApp>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    let mut args = args.into_iter();
    while let Some(arg) = args.next() {
        let arg = arg.as_ref();
        if let Some(value) = arg.strip_prefix("--app=") {
            return OrbitApp::parse(value);
        }
        if let Some(value) = arg.strip_prefix(OPEN_ARG) {
            return Some(match open_target(value) {
                OpenTarget::Event(_) | OpenTarget::CalendarUrl(_) => OrbitApp::Calendar,
                _ => OrbitApp::Mail,
            });
        }
        if arg == "--app" {
            return args
                .next()
                .and_then(|value| OrbitApp::parse(value.as_ref()));
        }
    }
    None
}

/// アプリのウィンドウを前に出し、そのウィンドウの名前を返す。まだ開いていなければ新しく開く。
/// 連絡先はまだ無いので、メールのウィンドウを出す。
///
/// 新しく開くときは、別のスレッドから作る。Windows では、同期のコマンドやイベントの処理の中
/// (メインスレッド) で WebView のウィンドウを作ると、WebView2 が画面を作り終えるのを待ったまま
/// 止まり、ウィンドウの枠だけが出て中身が描かれない (タスクバーの ID を付ける処理にも進まない)。
/// ここは画面のアプリの切り替え、二重起動、通知、アプリ専用の URL から呼ばれ、どれもその中に当たる。
pub fn open_app(app: &AppHandle, target: OrbitApp) -> &'static str {
    let target = match target {
        OrbitApp::Contacts => OrbitApp::Mail,
        other => other,
    };
    let label = target.window_label();
    if app.get_webview_window(label).is_some() {
        if target == OrbitApp::Mail {
            show_main_window(app);
        } else if let Some(window) = app.get_webview_window(label) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
        }
        return label;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        // 続けて 2 度頼まれたときは、同じ名前のウィンドウを 2 つ作らず、順に処理する。
        static CREATING: Mutex<()> = Mutex::new(());
        let _creating = CREATING.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(window) = app.get_webview_window(label) {
            let _ = window.unminimize();
            let _ = window.show();
            let _ = window.set_focus();
            return;
        }
        match create_app_window(&app, target, true) {
            Ok(window) => {
                let _ = window.set_focus();
            }
            Err(error) => eprintln!("{} のウィンドウを開けませんでした: {error}", target.path()),
        }
    });
    label
}

/// 画面のアプリの切り替え (メニューの Mail / Calendar) から呼ぶ。今のウィンドウは切り替えずに、
/// そのアプリのウィンドウを前に出す (無ければ新しく開く)。
/// 画面側は、呼べなかったとき (古い版、null) と見分けるために true を受け取り、false なら
/// 今のウィンドウで切り替える。
#[tauri::command]
pub(crate) fn open_app_window(app: AppHandle, name: String) -> bool {
    match OrbitApp::parse(&name) {
        Some(OrbitApp::Contacts) | None => false,
        Some(target) => {
            open_app(&app, target);
            true
        }
    }
}

/// 予定の通知が押された: カレンダーのウィンドウを出し、その予定を開くよう画面へ伝える。
/// event_id が無ければ (まとめた通知など) カレンダーを開くだけ。
/// アプリの起動直後で画面がまだ聞いていなくても届くよう、画面が take_pending_open_event で
/// 受け取りに来るまで覚えておく (イベントは「受け取りに来て」の合図も兼ねる)。
pub(crate) fn open_event(app: &AppHandle, target: OpenEventTarget) {
    let label = open_app(app, OrbitApp::Calendar);
    if let Ok(mut pending) = PENDING_OPEN_EVENT.lock() {
        *pending = Some((label, target.clone(), Instant::now()));
    }
    let _ = app.emit_to(label, OPEN_EVENT_EVENT, target);
}

/// まだ受け取っていない「予定を開いてほしい」を受け取る (1 度だけ)。
/// 頼んだウィンドウ以外から呼ばれたら何も返さない。
#[tauri::command]
pub(crate) fn take_pending_open_event(window: WebviewWindow) -> Option<OpenEventTarget> {
    let mut pending = PENDING_OPEN_EVENT.lock().ok()?;
    take_pending(&mut pending, window.label(), Instant::now())
}

/// 開く所を指定する引数 (ウィジェットを押したとき)。後ろは、メール `mail`、1 通 `mail/<ID>`、作成 `compose`、
/// カレンダー `calendar`、予定 `calendar/events/<ID>?o=<回>`、予定の作成 `calendar/new`、
/// 日や月 `calendar/day/2026-12-22`。
const OPEN_ARG: &str = "--open=";

#[derive(Debug, PartialEq)]
enum OpenTarget {
    Mail,
    Message(String),
    Compose,
    Event(OpenEventTarget),
    /// 予定の作成と、日や月。画面がアプリ専用の URL として読む。
    CalendarUrl(String),
}

/// 誰でも渡せる引数なので、知らない形のものはメールを開くだけにする。
fn open_target(value: &str) -> OpenTarget {
    if value == "compose" {
        return OpenTarget::Compose;
    }
    if let Some(id) = value.strip_prefix("mail/").filter(|id| is_message_id(id)) {
        return OpenTarget::Message(id.to_ascii_lowercase());
    }
    let url = format!("{APP_URL_SCHEME}://{value}");
    if value == "calendar/new" || is_date_target(value) {
        return OpenTarget::CalendarUrl(url);
    }
    match Url::parse(&url)
        .ok()
        .and_then(|url| reminder_xml::parse_event_url(&url))
    {
        Some(target) => OpenTarget::Event(target),
        None => OpenTarget::Mail,
    }
}

/// `calendar/day/2026-12-22` か `calendar/month/2026-12-22`。
fn is_date_target(value: &str) -> bool {
    value
        .strip_prefix("calendar/day/")
        .or_else(|| value.strip_prefix("calendar/month/"))
        .is_some_and(|date| {
            date.len() == 10
                && date.bytes().enumerate().all(|(index, byte)| match index {
                    4 | 7 => byte == b'-',
                    _ => byte.is_ascii_digit(),
                })
        })
}

/// 引数に開く所の指定 (`--open=…`) があれば開く。あれば true。
pub(crate) fn handle_open_args<S: AsRef<str>>(app: &AppHandle, args: &[S]) -> bool {
    let Some(value) = args
        .iter()
        .find_map(|arg| arg.as_ref().strip_prefix(OPEN_ARG))
    else {
        return false;
    };
    match open_target(value) {
        OpenTarget::Mail => {
            open_app(app, OrbitApp::Mail);
        }
        OpenTarget::Message(id) => {
            let label = open_app(app, OrbitApp::Mail);
            request(
                app,
                &PENDING_OPEN_MESSAGE,
                label,
                MESSAGE_REQUESTED_EVENT,
                id,
            );
        }
        OpenTarget::Compose => {
            default_apps::handle_url(app, "mailto:");
        }
        OpenTarget::Event(target) => open_event(app, target),
        OpenTarget::CalendarUrl(url) => {
            let label = open_app(app, OrbitApp::Calendar);
            request(
                app,
                &PENDING_CALENDAR_URL,
                label,
                OPEN_CALENDAR_URL_EVENT,
                url,
            );
        }
    }
    true
}

/// 画面が受け取りに来るまで覚えておき、合図を送る。
fn request(
    app: &AppHandle,
    slot: &Mutex<Option<(&'static str, String, Instant)>>,
    label: &'static str,
    event: &str,
    value: String,
) {
    if let Ok(mut pending) = slot.lock() {
        *pending = Some((label, value, Instant::now()));
    }
    let _ = app.emit_to(label, event, ());
}

/// まだ受け取っていない、カレンダーで開く URL を受け取る (1 度だけ)。
#[tauri::command]
pub(crate) fn take_pending_calendar_url(window: WebviewWindow) -> Option<String> {
    let mut pending = PENDING_CALENDAR_URL.lock().ok()?;
    take_pending(&mut pending, window.label(), Instant::now())
}

/// まだ受け取っていない、開いてほしいメールの ID を受け取る (1 度だけ)。
#[tauri::command]
pub(crate) fn take_pending_open_message(window: WebviewWindow) -> Option<String> {
    let mut pending = PENDING_OPEN_MESSAGE.lock().ok()?;
    take_pending(&mut pending, window.label(), Instant::now())
}

fn take_pending<T>(
    pending: &mut Option<(&'static str, T, Instant)>,
    label: &str,
    now: Instant,
) -> Option<T> {
    match pending {
        Some((_, _, at)) if now.duration_since(*at) > PENDING_OPEN_EVENT_TTL => {
            *pending = None;
            None
        }
        Some((owner, _, _)) if *owner == label => pending.take().map(|(_, target, _)| target),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_app_from_the_arguments() {
        assert_eq!(
            requested_app(["orbit-desktop.exe", "--app=mail"]),
            Some(OrbitApp::Mail)
        );
        assert_eq!(
            requested_app(["orbit-desktop", "--app", "calendar"]),
            Some(OrbitApp::Calendar)
        );
        assert_eq!(
            requested_app(["orbit-desktop", "--app=Contacts"]),
            Some(OrbitApp::Contacts)
        );
        assert_eq!(requested_app(["orbit-desktop"]), None);
        assert_eq!(requested_app(["orbit-desktop", "--app=photos"]), None);
        assert_eq!(requested_app(["orbit-desktop", "--app"]), None);
        assert_eq!(
            requested_app(["orbit-desktop", "--open=calendar/new"]),
            Some(OrbitApp::Calendar)
        );
        assert_eq!(
            requested_app(["orbit-desktop", "--open=compose"]),
            Some(OrbitApp::Mail)
        );
        // アプリ専用の URL (ログインから戻るとき) は、ここでは扱わない。
        assert_eq!(
            requested_app(["orbit-desktop", "jp.lunaproject.orbit.mail://oauth?code=x"]),
            None
        );
    }

    #[test]
    fn 開く所の指定を読む() {
        const ID: &str = "019aa0c2-7b3e-7c11-9d2f-0123456789ab";
        assert_eq!(open_target("mail"), OpenTarget::Mail);
        assert_eq!(
            open_target(&format!("mail/{ID}")),
            OpenTarget::Message(ID.into())
        );
        assert_eq!(open_target("mail/../settings"), OpenTarget::Mail);
        assert_eq!(open_target("compose"), OpenTarget::Compose);
        assert_eq!(
            open_target(&format!(
                "calendar/events/{ID}?o=2026-12-22T01%3A00%3A00.000Z"
            )),
            OpenTarget::Event(OpenEventTarget {
                event_id: Some(ID.into()),
                recurrence_id: Some("2026-12-22T01:00:00.000Z".into()),
            })
        );
        let empty = OpenEventTarget {
            event_id: None,
            recurrence_id: None,
        };
        assert_eq!(open_target("calendar"), OpenTarget::Event(empty.clone()));
        assert_eq!(open_target("calendar/day/x"), OpenTarget::Event(empty));
        for value in ["calendar/new", "calendar/day/2026-12-22"] {
            let url = format!("jp.lunaproject.orbit.mail://{value}");
            assert_eq!(open_target(value), OpenTarget::CalendarUrl(url));
        }
        assert_eq!(open_target("https://example.com"), OpenTarget::Mail);
    }

    #[test]
    fn 開いてほしい予定は頼んだウィンドウが_1_度だけ受け取る() {
        let target = OpenEventTarget {
            event_id: Some("019aa0c2-7b3e-7c11-9d2f-0123456789ab".into()),
            recurrence_id: None,
        };
        let at = Instant::now();
        let mut pending = Some((MAIN_WINDOW, target.clone(), at));
        assert_eq!(take_pending(&mut pending, "window-1", at), None);
        assert_eq!(
            take_pending(&mut pending, MAIN_WINDOW, at),
            Some(target.clone())
        );
        assert_eq!(take_pending(&mut pending, MAIN_WINDOW, at), None);

        // 古いものは捨てる (しばらくして開いた画面が、昔押した通知の予定を開かない)。
        let mut pending = Some((MAIN_WINDOW, target, at));
        let later = at + PENDING_OPEN_EVENT_TTL + Duration::from_secs(1);
        assert_eq!(take_pending(&mut pending, MAIN_WINDOW, later), None);
        assert!(pending.is_none());
    }
}
