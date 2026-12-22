//! Orbit のデスクトップ版 (いまは Orbit Mail のみ。カレンダーと連絡先は同じアプリのウィンドウとして足す)。
//! 画面は apps/web の静的出力をそのまま載せ、ここでは OS との橋渡しだけを受け持つ
//! (ウィンドウ枠、トレイ、未読数のバッジ、新着メールと予定の通知、外部リンク、自動更新)。

mod badge;
mod browser;
mod default_apps;
mod fonts;
mod idle;
mod launch;
mod link_browsers;
mod reminder_xml;
mod reminders;
mod session;
mod settings;
mod system_menu;
mod taskbar;
mod title_bar;
#[cfg(windows)]
mod toast;
mod toast_xml;
mod tray;
mod updater;
mod web_bundle;
mod widgets;
mod window_memory;

use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::image::Image;
use tauri::webview::NewWindowResponse;
use tauri::{
    AppHandle, Emitter, Manager, RunEvent, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
    WindowEvent,
};
use tauri_plugin_deep_link::DeepLinkExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

use settings::Settings;

pub(crate) const MAIN_WINDOW: &str = "main";
/// 追加で開くウィンドウの名前の先頭 (後ろに番号が付く)。capabilities/default.json と合わせる。
pub(crate) const EXTRA_WINDOW_PREFIX: &str = "window-";
/// 追加で開けるウィンドウの数の上限。
pub(crate) const MAX_EXTRA_WINDOWS: usize = 16;
/// 通知が押されたときに画面へ送るイベント。
pub(crate) const OPEN_MESSAGE_EVENT: &str = "desktop://open-message";
/// アプリ専用の URL で開かれたときに画面へ送るイベント。
const APP_URL_EVENT: &str = "desktop://app-url";
/// アプリ専用の URL のスキーム。外のブラウザーでの Google / Microsoft のログインから戻るときに使う
/// (tauri.conf.json の plugins.deep-link、Web 側の lib/native/oauth.ts と合わせる)。
pub(crate) const APP_URL_SCHEME: &str = "jp.lunaproject.orbit.mail";

pub(crate) struct AppState {
    pub settings: Mutex<Settings>,
    pub unread: AtomicU32,
    /// トレイの「終了」などで、本当に終了しようとしている。
    pub quitting: AtomicBool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct OpenMessage {
    pub message_id: Option<String>,
}

/// メインウィンドウを前面に出す (トレイに入っていれば戻す)。
pub(crate) fn show_main_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

pub(crate) fn quit(app: &AppHandle) {
    app.state::<AppState>()
        .quitting
        .store(true, Ordering::SeqCst);
    // 取得済みのアプリ本体の更新があれば、ここで入れる (Windows はインストーラーが動き、終わると起動し直す)。
    // 入れる前に画面に下書きなどを保存してもらい、その返事を待つので、メインスレッド (トレイのメニューなど)
    // を止めないよう別のスレッドで行う。
    if updater::has_pending(app) {
        let handle = app.clone();
        std::thread::spawn(move || {
            updater::install_pending(&handle);
            handle.exit(0);
        });
        return;
    }
    app.exit(0);
}

/// メッセージの ID (UUID) の形かどうか。画面から受け取った値を通知に載せる前に確かめる。
pub(crate) fn is_message_id(value: &str) -> bool {
    let bytes = value.as_bytes();
    bytes.len() == 36
        && bytes.iter().enumerate().all(|(index, byte)| match index {
            8 | 13 | 18 | 23 => *byte == b'-',
            _ => byte.is_ascii_hexdigit(),
        })
}

/// 新着メールを OS の通知で知らせる。押されたら、そのメールを開くよう画面へ伝える。
/// Windows では、ボタン (buttons) と返信欄 (reply) も付ける。押されたボタンと書いた文章は
/// 画面へイベント (desktop://notification-action) で渡し、画面が操作と送信を行う。
#[tauri::command]
fn notify_new_mail(
    app: AppHandle,
    window: WebviewWindow,
    title: String,
    body: String,
    message_id: Option<String>,
    buttons: Option<Vec<toast_xml::ToastButton>>,
    reply: Option<bool>,
) -> Result<(), String> {
    // どのウィンドウの画面も同じ新着メールを受け取る。通知が重ならないよう、メインウィンドウの分だけ出す。
    if window.label() != MAIN_WINDOW {
        return Ok(());
    }
    let message_id = message_id.filter(|id| is_message_id(id));
    #[cfg(windows)]
    {
        return toast::show(
            &app,
            &title,
            &body,
            message_id,
            &buttons.unwrap_or_default(),
            reply.unwrap_or(false),
        )
        .map_err(|error| error.to_string());
    }
    #[cfg(not(windows))]
    {
        // macOS と Linux は、通知そのものを押したときだけ (ボタンと返信欄は Windows のみ)。
        let _ = (buttons, reply);
        let mut builder = app.notification().builder().title(title).body(body);
        if let Some(id) = message_id {
            builder = builder.extra("messageId", id);
        }
        builder.show().map_err(|error| error.to_string())
    }
}

/// 既読にしたメールなどの通知を、通知センターから消す (Windows のみ。ほかの OS では何もしない)。
#[tauri::command]
fn dismiss_notifications(app: AppHandle, message_ids: Vec<String>) -> Result<(), String> {
    let message_ids: Vec<String> = message_ids
        .into_iter()
        .filter(|id| is_message_id(id))
        .take(500)
        .collect();
    #[cfg(windows)]
    {
        return toast::remove(&app, &message_ids).map_err(|error| error.to_string());
    }
    #[cfg(not(windows))]
    {
        let _ = (app, message_ids);
        Ok(())
    }
}

/// 受信トレイの未読数を、トレイとタスクバー (Dock) のアイコンに出す。
#[tauri::command]
fn set_unread_count(app: AppHandle, count: u32) {
    let state = app.state::<AppState>();
    if state.unread.swap(count, Ordering::SeqCst) == count {
        return;
    }
    badge::apply(&app, count);
}

/// アプリの画面そのもの (同梱したファイル、開発時は dev サーバー) かどうか。
pub(crate) fn is_app_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("localhost") | Some("127.0.0.1") => tauri::is_dev(),
            _ => false,
        },
        _ => false,
    }
}

/// メール本文のリンクなどを、OS の既定のブラウザーやメールソフト (tel: は電話のアプリ) で開く。
fn open_external(app: &AppHandle, url: &Url) {
    if matches!(url.scheme(), "http" | "https" | "mailto" | "tel") {
        let _ = app.opener().open_url(url.as_str(), None::<&str>);
    }
}

/// 画面から頼まれた外部の URL を、OS の既定のブラウザーやメールソフトで開く。
/// WebView の画面を移動させて on_navigation で止める道筋だと、http:// の URL は WebView2 が
/// 先に https:// へ切り替えようとし、相手が対応していないとウィンドウの上に
/// 「このサイトでは、安全な接続がサポートされていません」の警告を出してしまう。
/// ここでは WebView を通さずに直接渡すので、http:// でも警告は出ない。
/// 画面側は、呼べなかったとき (null、古いアプリ) と見分けるために true を受け取る。
///
/// target (アカウントに選んだブラウザーとプロファイル) か email (アカウントのアドレス。同じアドレスで
/// サインインしているプロファイルを探す) があれば、http(s) の URL はそのプロファイルで開く
/// (src/link_browsers.rs)。見つからない・開けないときは既定のブラウザーで開く。
/// ブラウザーを探して起動するのに時間がかかることがあるので、async (メインスレッドの外) で動かす。
#[tauri::command]
async fn open_external_url(
    app: AppHandle,
    url: String,
    target: Option<link_browsers::LinkTarget>,
    email: Option<String>,
) -> Result<bool, String> {
    let url = Url::parse(&url).map_err(|_| "開けない URL です。".to_string())?;
    if !matches!(url.scheme(), "http" | "https" | "mailto" | "tel") || is_app_url(&url) {
        return Err("開けない URL です。".into());
    }
    if (target.is_some() || email.is_some())
        && link_browsers::open(url.as_str(), target.as_ref(), email.as_deref())
    {
        return Ok(true);
    }
    open_external(&app, &url);
    Ok(true)
}

fn platform_name() -> &'static str {
    if cfg!(target_os = "macos") {
        "macos"
    } else if cfg!(windows) {
        "windows"
    } else {
        "linux"
    }
}

/// 追加のウィンドウで開ける、アプリの画面のパスかどうか ("/mail/accounts/…/messages/…?window=message" など)。
/// 以前の形 ("/accounts/…"、古い画面が渡すもの) も通す (画面が "/mail/…" に書き換える)。
/// 画面から受け取った値をそのまま URL にしないよう、形を確かめる。
pub(crate) fn is_app_path(path: &str) -> bool {
    path.len() <= 2048
        && path.starts_with('/')
        && !path.starts_with("//")
        && !path.contains("..")
        && !path.contains('\\')
        && path
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "/-_.~?&=%+@:,".contains(c))
}

/// 追加のウィンドウに付ける、空いている名前。上限まで開いていれば None。
fn free_window_label(app: &AppHandle) -> Option<String> {
    (1..=MAX_EXTRA_WINDOWS)
        .map(|index| format!("{EXTRA_WINDOW_PREFIX}{index}"))
        .find(|label| app.get_webview_window(label).is_none())
}

/// メールだけを出すウィンドウ (?window=message) のパスなら、そのメールの ID。
/// それ以外 (作成画面、メイン画面など) は None。
fn message_window_key(path: &str) -> Option<String> {
    let (path, query) = path.split_once('?')?;
    if !query.split('&').any(|pair| pair == "window=message") {
        return None;
    }
    let mut segments = path.split('/');
    segments.find(|segment| *segment == "messages")?;
    segments
        .next()
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
}

/// key のメールを出している追加のウィンドウ。URL は画面の状態に合わせて書き換わるので、いまの URL で比べる。
fn find_message_window(app: &AppHandle, key: &str) -> Option<WebviewWindow> {
    app.webview_windows()
        .into_iter()
        .filter(|(label, _)| window_memory::is_extra_window(label))
        .map(|(_, window)| window)
        .find(|window| {
            window
                .url()
                .ok()
                .as_ref()
                .and_then(session::path_of)
                .and_then(|path| message_window_key(&path))
                .is_some_and(|id| id == key)
        })
}

/// メールや作成画面などを、新しいウィンドウで開く。path はアプリの画面のパス。
/// ウィンドウどうしは同じ保存領域を使うので、ログインや設定はそのまま引き継がれる。
#[tauri::command]
async fn open_window(app: AppHandle, path: String) -> Result<bool, String> {
    if !is_app_path(&path) {
        return Err("開けないパスです。".into());
    }
    // 同じメールのウィンドウ (?window=message) が開いていれば、新しく作らずにそれを前に出す。
    if let Some(window) = message_window_key(&path).and_then(|key| find_message_window(&app, &key))
    {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
        return Ok(true);
    }
    let label = free_window_label(&app).ok_or("これ以上ウィンドウを開けません。")?;
    let window = create_window(
        &app,
        &label,
        Some(&path),
        true,
        launch::OrbitApp::Mail,
        true,
        None,
    )
    .map_err(|error| error.to_string())?;
    let _ = window.set_focus();
    // 画面側は、呼べなかったとき (null) と見分けるために true を受け取る。
    Ok(true)
}

/// アプリ (メール・カレンダー) のウィンドウを作る。メールはメインウィンドウ (src/launch.rs)。
/// visible が false なら隠したまま作る (カレンダーのショートカットから起動したときのメール)。
pub(crate) fn create_app_window(
    app: &AppHandle,
    target: launch::OrbitApp,
    visible: bool,
) -> tauri::Result<WebviewWindow> {
    let path = match target {
        launch::OrbitApp::Mail => None,
        other => Some(other.path()),
    };
    let window = create_window(
        app,
        target.window_label(),
        path,
        false,
        target,
        visible,
        None,
    )?;
    if !visible {
        // 前回の位置と大きさを戻すときに、表示の状態まで戻されることがあるので、改めて隠す。
        window.hide()?;
    }
    Ok(window)
}

/// ウィンドウを作る。見た目と動きは、メインウィンドウの設定 (tauri.conf.json) にそろえる。
/// path を渡すと、その画面を開く。popup は 1 つのことだけを出す追加のウィンドウ (メールや作成画面)
/// で、少し小さく開く。product はタスクバーなどに出すアイコンのアプリ。
/// 追加のウィンドウは、その種類 (メール・作成画面) を前回閉じたときの位置と大きさで開く
/// (src/window_memory.rs)。geometry を渡すと、その位置と大きさで開く (再起動の前のウィンドウを戻すとき)。
pub(crate) fn create_window(
    app: &AppHandle,
    label: &str,
    path: Option<&str>,
    popup: bool,
    product: launch::OrbitApp,
    visible: bool,
    geometry: Option<window_memory::Geometry>,
) -> tauri::Result<WebviewWindow> {
    let mut config = app
        .config()
        .app
        .windows
        .iter()
        .find(|window| window.label == MAIN_WINDOW)
        .cloned()
        .expect("tauri.conf.json に main ウィンドウの設定がありません");
    config.label = label.to_owned();
    config.visible = visible;
    if product == launch::OrbitApp::Calendar {
        config.title = "Orbit Calendar".into();
    }
    if let Some(path) = path {
        config.url = WebviewUrl::App(path.trim_start_matches('/').into());
    }
    if let Some(path) = path.filter(|_| popup) {
        // メインウィンドウより少し小さく開き、重なっても見分けやすくする。
        config.width = 1000.0;
        config.height = 720.0;
        // 作成専用のウィンドウには上部の行が無く、画面側が細いタイトルバーを出すので、
        // macOS の信号機ボタンは OS の既定の位置に置く (src/title_bar.rs)。
        if title_bar::is_compose_path(path) {
            config.traffic_light_position = None;
        }
    }
    let extra_kind = window_memory::is_extra_window(label)
        .then(|| window_memory::kind_of(path.unwrap_or_default()));
    if let Some(kind) = &extra_kind {
        window_memory::apply(app, &mut config, kind, geometry);
    }
    // 信号機ボタンを上部の行の高さに下げたか。画面側は、上部の行が無い画面で出す細いタイトルバーを
    // その高さにそろえる (globals.css の data-desktop-lights)。
    let lights_inset = cfg!(target_os = "macos") && config.traffic_light_position.is_some();

    // 画面が描かれる前に、デスクトップ版であることを html に印を付けて伝える
    // (タイトルバーの分の余白を最初から確保し、表示がずれないようにする)。
    let script = format!(
        r#"(function () {{
  var mark = function () {{
    var html = document.documentElement;
    html.dataset.desktop = "{platform}";
    if ({lights_inset}) html.dataset.desktopLights = "inset";
    // スペルチェックの波線と翻訳の提案を出さない (入力欄は html の指定を引き継ぐ)。
    html.spellcheck = false;
    html.setAttribute("translate", "no");
  }};
  if (document.documentElement) return mark();
  new MutationObserver(function (_, observer) {{
    if (!document.documentElement) return;
    observer.disconnect();
    mark();
  }}).observe(document, {{ childList: true }});
}})();"#,
        platform = platform_name(),
        lights_inset = lights_inset
    );

    let navigation_handle = app.clone();
    let new_window_handle = app.clone();
    let window = WebviewWindowBuilder::from_config(app, &config)?
        .initialization_script(script)
        // 右クリックメニューの「貼り付け」で、確認なしにクリップボードを読めるようにする
        // (WebView の標準のメニューは画面側で止め、アプリのメニューを出している)。
        .enable_clipboard_access()
        // ブラウザー標準の自動入力 (以前に入力した値の候補) を出さない。WebView2 は autocomplete="off" を
        // 守らないことがあるので、WebView ごと止める。パスワードの保存は WebView2 の既定で切れている。
        // この設定が効くのは Windows のみ (macOS / Linux は Tauri が対応していない。入力欄の autocomplete="off" で止める)。
        .general_autofill_enabled(false)
        // タスクバーなどに出すウィンドウのアイコン。アプリ本体のアイコンは Orbit 共通のものなので、
        // ウィンドウにはそのアプリ (メール・カレンダー) のアイコンを付ける。
        .icon(Image::from_bytes(window_icon(product))?)?
        // アプリの画面の外へは移動させず、外部の URL はブラウザーで開く
        // (Google / Microsoft のログイン画面もここを通る)。
        .on_navigation(move |url| {
            if is_app_url(url) {
                return true;
            }
            open_external(&navigation_handle, url);
            false
        })
        .on_new_window(move |url, _features| {
            open_external(&new_window_handle, &url);
            NewWindowResponse::Deny
        })
        .build()?;
    if let Some(kind) = &extra_kind {
        window_memory::track(app, &window, kind);
    }
    browser::disable_browser_keys(&window);
    browser::enable_pinch_zoom(&window);
    // Windows のタスクバーで、アプリごとに別のボタン (そのアプリのアイコン) にする。
    taskbar::assign(app, &window, product);
    Ok(window)
}

/// ウィンドウのアイコン (PNG)。
fn window_icon(product: launch::OrbitApp) -> &'static [u8] {
    match product {
        launch::OrbitApp::Calendar => include_bytes!("../icons/apps/orbit-calendar.png"),
        launch::OrbitApp::Contacts => include_bytes!("../icons/apps/orbit-contacts.png"),
        launch::OrbitApp::Mail => include_bytes!("../icons/apps/orbit-mail.png"),
    }
}

pub fn run() {
    // アンインストーラーからの呼び出し。画面は出さずに終わる。
    if std::env::args().nth(1).as_deref() == Some(widgets::UNREGISTER_ARG) {
        widgets::unregister();
        return;
    }
    let app = tauri::Builder::default()
        // 二重に起動されたら、すでに開いているウィンドウを前に出す。ショートカットから
        // 起動されたときは、そのアプリ (--app=mail など) のウィンドウを出す (src/launch.rs)。
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            // メールやカレンダーのリンク (既定のアプリにしたとき) なら、作成画面や購読を開く
            // (src/default_apps.rs)。そのウィンドウも前に出す。
            if default_apps::handle_args(app, &args) {
                return;
            }
            // ウィジェットを押したとき (--open=mail/<ID> など)。
            if launch::handle_open_args(app, &args) {
                return;
            }
            launch::open_app(
                app,
                launch::requested_app(&args).unwrap_or(launch::OrbitApp::Mail),
            );
        }))
        .plugin(tauri_plugin_deep_link::init())
        // アプリのウィンドウ (メール、カレンダー) の位置と大きさは名前ごとに覚えて戻す。追加のウィンドウは
        // 名前が使い回されるので、種類ごとに src/window_memory.rs で覚える。
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_filter(|label| !window_memory::is_extra_window(label))
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        // opener の「target=_blank のリンクを押したらブラウザーで開く」スクリプトは入れない。
        // Windows では初期化スクリプトが埋め込みの枠 (iframe) の中にも入るため、予定の地図
        // (Google マップの埋め込み) の「マップで開く」などで、このスクリプトがクリックを止めてから
        // 枠のオリジン (google.com) からアプリのコマンドを呼ぼうとし、許可されずに何も起きなかった。
        // アプリの画面のリンクは画面側 (lib/external-links.ts) で受け、枠の中の target=_blank は
        // on_new_window で受けてブラウザーへ渡すので、このスクリプトは要らない。
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            notify_new_mail,
            dismiss_notifications,
            reminders::reminder_capabilities,
            reminders::schedule_reminders,
            reminders::clear_reminders,
            reminders::notify_calendar,
            launch::take_pending_open_event,
            launch::take_pending_calendar_url,
            launch::take_pending_open_message,
            widgets::publish_widget_session,
            widgets::set_widget_calendars,
            default_apps::take_pending_mailto,
            default_apps::take_pending_webcal,
            default_apps::default_app_status,
            default_apps::make_default_app,
            launch::open_app_window,
            set_unread_count,
            open_window,
            open_external_url,
            link_browsers::list_browser_profiles,
            browser::force_reload,
            browser::save_file,
            fonts::list_fonts,
            system_menu::show_system_menu,
            title_bar::title_bar_double_click,
            web_bundle::app_update_info,
            web_bundle::app_update_fetch_manifest,
            web_bundle::app_update_download,
            web_bundle::app_update_ready,
            web_bundle::app_update_apply,
            updater::native_update_configure,
            updater::native_update_status,
            updater::native_update_check,
            updater::native_update_install_now,
            session::restart_prepared,
            idle::system_idle_seconds
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            app.manage(AppState {
                settings: Mutex::new(settings::load(&handle)),
                unread: AtomicU32::new(0),
                quitting: AtomicBool::new(false),
            });

            updater::setup(&handle)?;
            // 予定のリマインダーのタイマー (src/reminders.rs)。コマンドより先に状態を置く。
            reminders::start(&handle);
            // ショートカット (--app=calendar など) から起動されたら、そのアプリのウィンドウを開く。
            // メールのウィンドウ (メイン) は、新着メールと予定の通知を受け持つので、隠して作っておく
            // (トレイから出せる)。
            let requested = launch::requested_app(std::env::args());
            // 更新のために再起動したのなら、再起動の前に開いていたウィンドウと画面を戻す (src/session.rs)。
            let restored = session::take(&handle);
            // 再起動では最初の起動の引数がそのまま渡されるので、メールやカレンダーのリンクで
            // 起動していても、再起動の後にはもう一度開かない。
            let link_args = restored
                .is_none()
                .then(|| std::env::args().collect::<Vec<_>>());
            match (restored, requested) {
                (Some(session), requested) => {
                    session::restore(&handle, &session)?;
                    // 再起動では最初の起動の引数がそのまま渡されるので、引数が変わっていない
                    // (新しく頼まれたのではない) ときは、閉じていたカレンダーを開かない。
                    if requested == Some(launch::OrbitApp::Calendar)
                        && session.requested_anew(&session::launch_args())
                    {
                        launch::open_app(&handle, launch::OrbitApp::Calendar);
                    }
                }
                (None, Some(launch::OrbitApp::Calendar)) => {
                    create_app_window(&handle, launch::OrbitApp::Mail, false)?;
                    launch::open_app(&handle, launch::OrbitApp::Calendar);
                }
                (None, _) => {
                    create_app_window(&handle, launch::OrbitApp::Mail, true)?;
                }
            }
            tray::setup(&handle)?;

            // メールやカレンダーのリンクで起動された (Windows と Linux。既定のアプリにしたとき)。
            if let Some(args) = link_args {
                default_apps::handle_args(&handle, &args);
                launch::handle_open_args(&handle, &args);
            }
            widgets::register(&handle);

            // インストーラーを通さずに動かしているとき (開発中、Linux の AppImage) も、
            // アプリ専用の URL でこのアプリが開くようにする。
            #[cfg(any(target_os = "linux", all(debug_assertions, windows)))]
            let _ = app.deep_link().register_all();

            // 予定の通知 (Windows のトースト) を押してアプリが起動されたときは、その予定を開く
            // (起動の引数の URL。画面が受け取りに来るまで launch.rs が覚えておく)。
            if let Ok(Some(urls)) = app.deep_link().get_current() {
                for url in urls {
                    // macOS でメールやカレンダーのリンクから起動されたとき。
                    if default_apps::handle_url(&handle, url.as_str()) {
                        continue;
                    }
                    if let Some(target) = reminder_xml::parse_event_url(&url) {
                        launch::open_event(&handle, target);
                    }
                }
            }

            // 外のブラウザーでのログインから戻ってきたら、ウィンドウを前に出して画面へ渡す。
            // 予定の URL (jp.lunaproject.orbit.mail://calendar/events/<id>) なら、カレンダーでその予定を開く。
            let url_handle = handle.clone();
            app.deep_link().on_open_url(move |event| {
                for url in event.urls() {
                    // メールやカレンダーのリンク (macOS。Windows と Linux は単一インスタンスの引数で届く)。
                    if default_apps::handle_url(&url_handle, url.as_str()) {
                        continue;
                    }
                    if url.scheme() != APP_URL_SCHEME {
                        continue;
                    }
                    if let Some(target) = reminder_xml::parse_event_url(&url) {
                        launch::open_event(&url_handle, target);
                        continue;
                    }
                    show_main_window(&url_handle);
                    let _ = url_handle.emit_to(MAIN_WINDOW, APP_URL_EVENT, url.to_string());
                }
            });

            // 通知が押されたら、ウィンドウを前に出してそのメールを開く。
            // 予定の通知 (macOS / Linux) なら、カレンダーでその予定を開く。
            let action_handle = handle.clone();
            app.notification().on_action(move |action| {
                if action.action_id() != "tap" {
                    return;
                }
                if let Some(target) = action
                    .notification()
                    .and_then(|notification| reminders::target_from_extra(notification.extra()))
                {
                    launch::open_event(&action_handle, target);
                    return;
                }
                let message_id = action
                    .notification()
                    .and_then(|notification| notification.extra().get("messageId"))
                    .and_then(|value| value.as_str())
                    .filter(|id| is_message_id(id))
                    .map(str::to_owned);
                show_main_window(&action_handle);
                let _ = action_handle.emit_to(
                    MAIN_WINDOW,
                    OPEN_MESSAGE_EVENT,
                    OpenMessage { message_id },
                );
            })?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // 動かしたり大きさを変えたりしたら、少し後に保存する (終了のときだけだと、更新や
            // OS の終了で失われるため)。追加のウィンドウは window_memory::track が受け持つ。
            if matches!(event, WindowEvent::Moved(_) | WindowEvent::Resized(_))
                && !window_memory::is_extra_window(window.label())
            {
                window_memory::schedule_save(window.app_handle());
            }
            if window.label() != MAIN_WINDOW {
                // カレンダーのウィンドウを閉じて、ほかに見えているアプリのウィンドウが無く、
                // 「閉じてもトレイに残す」が切ってあれば終了する (隠れたメインウィンドウだけを残さない)。
                if matches!(event, WindowEvent::Destroyed)
                    && launch::OrbitApp::from_window_label(window.label()).is_some()
                {
                    let app = window.app_handle();
                    let keep_running = app
                        .state::<AppState>()
                        .settings
                        .lock()
                        .map(|s| s.close_to_tray)
                        .unwrap_or(true);
                    let others_visible = app.webview_windows().iter().any(|(label, other)| {
                        label != window.label()
                            && launch::OrbitApp::from_window_label(label).is_some()
                            && other.is_visible().unwrap_or(false)
                    });
                    if !keep_running && !others_visible {
                        quit(app);
                    }
                }
                return;
            }
            if let WindowEvent::CloseRequested { api, .. } = event {
                let state = window.state::<AppState>();
                let keep_running = state
                    .settings
                    .lock()
                    .map(|s| s.close_to_tray)
                    .unwrap_or(true);
                // 閉じてもトレイに残し、新着メールの通知を受け続ける。
                if keep_running && !state.quitting.load(Ordering::SeqCst) {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .build({
            // 画面は、取得した新しい版があればそちらから配信する (src/web_bundle.rs)。
            let mut context = tauri::generate_context!();
            let embedded = context.set_assets(Box::new(web_bundle::Empty));
            context.set_assets(Box::new(web_bundle::OverlayAssets::new(embedded)));
            context
        })
        .expect("Orbit を起動できませんでした");

    app.run(|app, event| match event {
        // macOS で Dock のアイコンが押されたら、閉じていたウィンドウを戻す。
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } => show_main_window(app),
        RunEvent::ExitRequested { .. } => {
            app.state::<AppState>()
                .quitting
                .store(true, Ordering::SeqCst);
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    #[test]
    fn message_window_key_reads_message_windows_only() {
        assert_eq!(
            message_window_key("/mail/accounts/a/mailboxes/b/messages/m1?window=message")
                .as_deref(),
            Some("m1")
        );
        assert_eq!(
            message_window_key("/accounts/a/messages/m2/single?window=message&fresh=1").as_deref(),
            Some("m2")
        );
        assert_eq!(message_window_key("/accounts/a/messages/m1"), None);
        assert_eq!(
            message_window_key("/accounts/a/messages/m1?window=compose"),
            None
        );
        assert_eq!(message_window_key("/compose?window=message"), None);
    }

    use super::*;

    #[test]
    fn message_id_must_be_uuid() {
        assert!(is_message_id("019aa0c2-7b3e-7c11-9d2f-0123456789ab"));
        assert!(!is_message_id("019aa0c2-7b3e-7c11-9d2f-0123456789a"));
        assert!(!is_message_id("019aa0c2_7b3e_7c11_9d2f_0123456789ab"));
        assert!(!is_message_id("../../etc/passwd"));
    }

    #[test]
    fn extra_windows_open_only_app_paths() {
        assert!(is_app_path("/"));
        assert!(is_app_path(
            "/accounts/019aa0c2-7b3e-7c11-9d2f-0123456789ab/messages/019aa0c2-7b3e-7c11-9d2f-0123456789ac/single"
        ));
        assert!(is_app_path("/compose/new"));
        assert!(is_app_path("/mail/compose/new?window=compose&fresh=1"));
        assert!(is_app_path(
            "/mail/accounts/019aa0c2-7b3e-7c11-9d2f-0123456789ab/messages/019aa0c2-7b3e-7c11-9d2f-0123456789ac?window=message"
        ));
        assert!(is_app_path("/settings/common/accounts"));
        assert!(is_app_path("/?q=%E8%AB%8B%E6%B1%82%E6%9B%B8&unread=1"));
        assert!(!is_app_path("https://example.com/"));
        assert!(!is_app_path("//example.com/"));
        assert!(!is_app_path("/../secret"));
        assert!(!is_app_path("/a b"));
        assert!(!is_app_path("/a#b"));
        assert!(!is_app_path(""));
    }

    #[test]
    fn only_app_urls_stay_in_the_window() {
        let url = |value: &str| Url::parse(value).unwrap();
        assert!(is_app_url(&url("tauri://localhost/login")));
        assert!(is_app_url(&url("http://tauri.localhost/")));
        assert!(is_app_url(&url("about:srcdoc")));
        assert!(!is_app_url(&url(
            "https://accounts.google.com/o/oauth2/v2/auth"
        )));
        assert!(!is_app_url(&url("https://tauri.localhost.example.com/")));
        assert!(!is_app_url(&url("mailto:someone@example.com")));
        assert!(!is_app_url(&url("file:///etc/passwd")));
    }
}
