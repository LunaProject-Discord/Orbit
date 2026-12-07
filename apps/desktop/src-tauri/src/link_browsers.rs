//! メールのリンクを、アカウントごとに選んだブラウザーのプロファイルで開く。
//!
//! - Chromium 系 (Edge・Chrome・Brave・Vivaldi・Chromium): プロファイルの一覧は、ブラウザーの
//!   データのフォルダーにある `Local State` (JSON) の `profile.info_cache` から読む。開くときは
//!   `--profile-directory=<フォルダー名>` を付けて実行ファイルを起動する。起動中のブラウザーがあれば、
//!   Chromium がその中で指定のプロファイルのウィンドウに開く (Chromium のテスト
//!   SecondLaunchWithProfileDir で確かめられている動き)。
//! - Firefox: `profiles.ini` の Name を読み、`-P <名前>` を付けて起動する。
//!
//! 一覧はその場で読むだけで、どこにも保存しない。`Local State` と `profiles.ini` は書き換えない。
//! 開けなかったとき (ブラウザーやプロファイルが見つからない、起動に失敗した) は呼ぶ側が
//! 既定のブラウザーで開く。

use std::path::PathBuf;
use std::process::Command;

use serde::{Deserialize, Serialize};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum Kind {
    Chromium,
    Firefox,
}

/// 対応するブラウザー。並びは自動で探すときの順 (アドレスが一致するプロファイルを先に見つけた方)。
struct Known {
    id: &'static str,
    name: &'static str,
    kind: Kind,
}

const KNOWN: &[Known] = &[
    Known {
        id: "edge",
        name: "Microsoft Edge",
        kind: Kind::Chromium,
    },
    Known {
        id: "chrome",
        name: "Google Chrome",
        kind: Kind::Chromium,
    },
    Known {
        id: "brave",
        name: "Brave",
        kind: Kind::Chromium,
    },
    Known {
        id: "vivaldi",
        name: "Vivaldi",
        kind: Kind::Chromium,
    },
    Known {
        id: "chromium",
        name: "Chromium",
        kind: Kind::Chromium,
    },
    Known {
        id: "firefox",
        name: "Firefox",
        kind: Kind::Firefox,
    },
];

/// 画面に渡すブラウザー。
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BrowserInfo {
    pub id: String,
    pub name: String,
    pub profiles: Vec<ProfileInfo>,
}

/// 画面に渡すプロファイル。id は Chromium 系ならフォルダー名 ("Default"、"Profile 2")、
/// Firefox ならプロファイルの名前。
#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProfileInfo {
    pub id: String,
    pub name: String,
    /// ブラウザーにサインインしているアカウントのアドレス。無ければ None。
    pub email: Option<String>,
}

/// 画面から受け取る、開く先のブラウザーとプロファイル。
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkTarget {
    pub browser: String,
    pub profile: String,
}

/// この端末で見つかったブラウザーの実行場所とデータの場所。
struct Installed {
    known: &'static Known,
    /// 起動するもの。macOS では .app のフォルダー、ほかの OS では実行ファイル。
    launch: PathBuf,
    /// Chromium 系は User Data のフォルダー、Firefox は profiles.ini のあるフォルダー。
    data: PathBuf,
}

/// Chromium の `Local State` から、プロファイルの一覧を読む。並びは `profile.profiles_order`
/// (ブラウザーのプロファイルの並び) があればそれ、無ければフォルダー名の順。
pub(crate) fn parse_local_state(text: &str) -> Vec<ProfileInfo> {
    let Ok(value) = serde_json::from_str::<serde_json::Value>(text) else {
        return Vec::new();
    };
    let Some(cache) = value
        .get("profile")
        .and_then(|profile| profile.get("info_cache"))
        .and_then(|cache| cache.as_object())
    else {
        return Vec::new();
    };
    let mut order: Vec<String> = value
        .get("profile")
        .and_then(|profile| profile.get("profiles_order"))
        .and_then(|order| order.as_array())
        .map(|order| {
            order
                .iter()
                .filter_map(|dir| dir.as_str())
                .filter(|dir| cache.contains_key(*dir))
                .map(str::to_string)
                .collect()
        })
        .unwrap_or_default();
    let mut rest: Vec<&String> = cache.keys().filter(|dir| !order.contains(dir)).collect();
    rest.sort();
    order.extend(rest.into_iter().cloned());
    order
        .into_iter()
        .filter(|dir| is_safe_profile_id(dir))
        .map(|dir| {
            let entry = &cache[&dir];
            let text = |key: &str| {
                entry
                    .get(key)
                    .and_then(|value| value.as_str())
                    .map(str::trim)
                    .filter(|value| !value.is_empty())
                    .map(str::to_string)
            };
            let email = text("user_name").filter(|value| value.contains('@'));
            ProfileInfo {
                name: text("name").unwrap_or_else(|| dir.clone()),
                id: dir,
                email,
            }
        })
        .collect()
}

/// Firefox の `profiles.ini` から、プロファイルの名前を読む。
pub(crate) fn parse_profiles_ini(text: &str) -> Vec<ProfileInfo> {
    let mut profiles = Vec::new();
    let mut in_profile = false;
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            in_profile = line
                .trim_start_matches('[')
                .trim_end_matches(']')
                .starts_with("Profile");
            continue;
        }
        if !in_profile {
            continue;
        }
        if let Some(name) = line.strip_prefix("Name=") {
            let name = name.trim();
            if is_safe_profile_id(name) && !profiles.iter().any(|p: &ProfileInfo| p.id == name) {
                profiles.push(ProfileInfo {
                    id: name.to_string(),
                    name: name.to_string(),
                    email: None,
                });
            }
        }
    }
    profiles
}

/// 起動の引数に入れてよいプロファイルの名前か。空、長すぎるもの、制御文字、
/// オプションと読まれうる "-" で始まるものは受け付けない。
fn is_safe_profile_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 256 && !id.starts_with('-') && !id.chars().any(|c| c.is_control())
}

/// アドレスが一致するプロファイルを探す (大文字と小文字は区別しない)。
pub(crate) fn find_by_email<'a>(
    browsers: &'a [BrowserInfo],
    email: &str,
) -> Option<(&'a BrowserInfo, &'a ProfileInfo)> {
    let email = email.trim();
    if email.is_empty() {
        return None;
    }
    browsers.iter().find_map(|browser| {
        browser
            .profiles
            .iter()
            .find(|profile| {
                profile
                    .email
                    .as_deref()
                    .is_some_and(|value| value.eq_ignore_ascii_case(email))
            })
            .map(|profile| (browser, profile))
    })
}

/// 起動するときの引数 (URL は最後)。URL は http(s) に限っているので "-" では始まらない。
fn launch_args(kind: Kind, profile: &str, url: &str) -> Vec<String> {
    match kind {
        Kind::Chromium => vec![format!("--profile-directory={profile}"), url.to_string()],
        Kind::Firefox => vec!["-P".into(), profile.to_string(), url.to_string()],
    }
}

fn env_path(name: &str) -> Option<PathBuf> {
    std::env::var_os(name)
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
}

#[cfg(any(windows, target_os = "macos"))]
fn first_existing(candidates: Vec<PathBuf>) -> Option<PathBuf> {
    candidates.into_iter().find(|path| path.exists())
}

#[cfg(windows)]
fn locate(known: &'static Known) -> Option<Installed> {
    let local = env_path("LOCALAPPDATA");
    let roaming = env_path("APPDATA");
    let program_files: Vec<PathBuf> = ["ProgramFiles", "ProgramFiles(x86)", "ProgramW6432"]
        .iter()
        .filter_map(|name| env_path(name))
        .chain(local.clone())
        .collect();
    let (exe, data): (&[&str], Option<PathBuf>) = match known.id {
        "edge" => (
            &["Microsoft", "Edge", "Application", "msedge.exe"],
            local.map(|dir| dir.join("Microsoft").join("Edge").join("User Data")),
        ),
        "chrome" => (
            &["Google", "Chrome", "Application", "chrome.exe"],
            local.map(|dir| dir.join("Google").join("Chrome").join("User Data")),
        ),
        "brave" => (
            &["BraveSoftware", "Brave-Browser", "Application", "brave.exe"],
            local.map(|dir| {
                dir.join("BraveSoftware")
                    .join("Brave-Browser")
                    .join("User Data")
            }),
        ),
        "vivaldi" => (
            &["Vivaldi", "Application", "vivaldi.exe"],
            local.map(|dir| dir.join("Vivaldi").join("User Data")),
        ),
        "firefox" => (
            &["Mozilla Firefox", "firefox.exe"],
            roaming.map(|dir| dir.join("Mozilla").join("Firefox")),
        ),
        _ => return None,
    };
    let launch = first_existing(
        program_files
            .iter()
            .map(|root| exe.iter().fold(root.clone(), |path, part| path.join(part)))
            .collect(),
    )?;
    Some(Installed {
        known,
        launch,
        data: data?,
    })
}

#[cfg(target_os = "macos")]
fn locate(known: &'static Known) -> Option<Installed> {
    let home = env_path("HOME")?;
    let support = home.join("Library").join("Application Support");
    let (app, data) = match known.id {
        "edge" => ("Microsoft Edge.app", support.join("Microsoft Edge")),
        "chrome" => ("Google Chrome.app", support.join("Google").join("Chrome")),
        "brave" => (
            "Brave Browser.app",
            support.join("BraveSoftware").join("Brave-Browser"),
        ),
        "vivaldi" => ("Vivaldi.app", support.join("Vivaldi")),
        "chromium" => ("Chromium.app", support.join("Chromium")),
        "firefox" => ("Firefox.app", support.join("Firefox")),
        _ => return None,
    };
    let launch = first_existing(vec![
        PathBuf::from("/Applications").join(app),
        home.join("Applications").join(app),
    ])?;
    Some(Installed {
        known,
        launch,
        data,
    })
}

#[cfg(all(unix, not(target_os = "macos")))]
fn locate(known: &'static Known) -> Option<Installed> {
    let home = env_path("HOME")?;
    let config = env_path("XDG_CONFIG_HOME").unwrap_or_else(|| home.join(".config"));
    let (names, data): (&[&str], Vec<PathBuf>) = match known.id {
        "edge" => (
            &["microsoft-edge", "microsoft-edge-stable"],
            vec![config.join("microsoft-edge")],
        ),
        "chrome" => (
            &["google-chrome", "google-chrome-stable"],
            vec![config.join("google-chrome")],
        ),
        "brave" => (
            &["brave-browser", "brave"],
            vec![config.join("BraveSoftware").join("Brave-Browser")],
        ),
        "vivaldi" => (&["vivaldi", "vivaldi-stable"], vec![config.join("vivaldi")]),
        "chromium" => (
            &["chromium", "chromium-browser"],
            vec![config.join("chromium")],
        ),
        "firefox" => (
            &["firefox"],
            vec![
                home.join(".mozilla").join("firefox"),
                home.join("snap")
                    .join("firefox")
                    .join("common")
                    .join(".mozilla")
                    .join("firefox"),
            ],
        ),
        _ => return None,
    };
    let path = env_path("PATH")?;
    let launch = std::env::split_paths(&path)
        .flat_map(|dir| names.iter().map(move |name| dir.join(name)))
        .find(|candidate| candidate.is_file())?;
    let data = data
        .into_iter()
        .find(|dir| dir.exists())
        .unwrap_or_else(|| config.join(known.id));
    Some(Installed {
        known,
        launch,
        data,
    })
}

fn profiles_of(installed: &Installed) -> Vec<ProfileInfo> {
    let file = match installed.known.kind {
        Kind::Chromium => installed.data.join("Local State"),
        Kind::Firefox => installed.data.join("profiles.ini"),
    };
    let Ok(text) = std::fs::read_to_string(&file) else {
        return Vec::new();
    };
    match installed.known.kind {
        Kind::Chromium => parse_local_state(&text),
        Kind::Firefox => parse_profiles_ini(&text),
    }
}

fn installed_browsers() -> Vec<Installed> {
    KNOWN.iter().filter_map(locate).collect()
}

fn describe(installed: &Installed) -> BrowserInfo {
    BrowserInfo {
        id: installed.known.id.to_string(),
        name: installed.known.name.to_string(),
        profiles: profiles_of(installed),
    }
}

/// この端末で見つかったブラウザーとプロファイル (プロファイルが 1 つも無いブラウザーは出さない)。
#[tauri::command]
pub fn list_browser_profiles() -> Vec<BrowserInfo> {
    installed_browsers()
        .iter()
        .map(describe)
        .filter(|browser| !browser.profiles.is_empty())
        .collect()
}

fn spawn(installed: &Installed, profile: &str, url: &str) -> bool {
    let args = launch_args(installed.known.kind, profile, url);
    let mut command = if cfg!(target_os = "macos") {
        // 起動中のアプリには、open の --args が渡らない。-n で新しく起動すると、
        // ブラウザー自身が起動中のものへ引き継ぐ (Chromium・Firefox とも)。
        let mut command = Command::new("open");
        command
            .arg("-n")
            .arg("-a")
            .arg(&installed.launch)
            .arg("--args");
        command
    } else {
        Command::new(&installed.launch)
    };
    command.args(&args);
    command.spawn().is_ok()
}

/// 指定のブラウザーとプロファイルで開く。見つからなければ開かずに false。
fn open_target(target: &LinkTarget, url: &str) -> bool {
    let Some(installed) = installed_browsers()
        .into_iter()
        .find(|installed| installed.known.id == target.browser)
    else {
        return false;
    };
    // 画面から来た名前は、そのまま引数にせず、今あるプロファイルの中から選ぶ。
    let profiles = profiles_of(&installed);
    let Some(profile) = profiles.iter().find(|profile| profile.id == target.profile) else {
        return false;
    };
    spawn(&installed, &profile.id, url)
}

/// アドレスが一致するプロファイルで開く。見つからなければ開かずに false。
fn open_matching(email: &str, url: &str) -> bool {
    let installed = installed_browsers();
    let browsers: Vec<BrowserInfo> = installed.iter().map(describe).collect();
    let Some((browser, profile)) = find_by_email(&browsers, email) else {
        return false;
    };
    let Some(installed) = installed.iter().find(|item| item.known.id == browser.id) else {
        return false;
    };
    spawn(installed, &profile.id, url)
}

/// http(s) の URL を、指定のプロファイル (target) か、アドレスが一致するプロファイル (email) で開く。
/// どちらでも開けなければ false (呼ぶ側が既定のブラウザーで開く)。
pub(crate) fn open(url: &str, target: Option<&LinkTarget>, email: Option<&str>) -> bool {
    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return false;
    }
    if let Some(target) = target {
        return open_target(target, url);
    }
    match email {
        Some(email) => open_matching(email, url),
        None => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_local_state_profiles_in_browser_order() {
        let text = r#"{
          "profile": {
            "profiles_order": ["Profile 2", "Default"],
            "info_cache": {
              "Default": { "name": "個人", "user_name": "Aoi@Example.com" },
              "Profile 2": { "name": "仕事", "user_name": "aoi@contoso.com" },
              "Profile 3": { "name": "サインインなし", "user_name": "" },
              "--evil": { "name": "x" }
            }
          }
        }"#;
        let profiles = parse_local_state(text);
        assert_eq!(
            profiles,
            vec![
                ProfileInfo {
                    id: "Profile 2".into(),
                    name: "仕事".into(),
                    email: Some("aoi@contoso.com".into())
                },
                ProfileInfo {
                    id: "Default".into(),
                    name: "個人".into(),
                    email: Some("Aoi@Example.com".into())
                },
                ProfileInfo {
                    id: "Profile 3".into(),
                    name: "サインインなし".into(),
                    email: None
                },
            ]
        );
    }

    #[test]
    fn broken_local_state_has_no_profiles() {
        assert!(parse_local_state("not json").is_empty());
        assert!(parse_local_state("{}").is_empty());
    }

    #[test]
    fn reads_firefox_profile_names() {
        let text = "[Install4F96D1932A9F858E]\nDefault=Profiles/a.default-release\n\n[Profile1]\nName=仕事\nIsRelative=1\nPath=Profiles/b.work\n\n[Profile0]\nName=default-release\nIsRelative=1\nPath=Profiles/a.default-release\nDefault=1\n\n[General]\nStartWithLastProfile=1\n";
        let names: Vec<String> = parse_profiles_ini(text).into_iter().map(|p| p.id).collect();
        assert_eq!(
            names,
            vec!["仕事".to_string(), "default-release".to_string()]
        );
    }

    #[test]
    fn finds_profile_by_email_ignoring_case() {
        let browsers = vec![
            BrowserInfo {
                id: "edge".into(),
                name: "Microsoft Edge".into(),
                profiles: vec![ProfileInfo {
                    id: "Profile 1".into(),
                    name: "仕事".into(),
                    email: Some("Aoi@Contoso.com".into()),
                }],
            },
            BrowserInfo {
                id: "chrome".into(),
                name: "Google Chrome".into(),
                profiles: vec![ProfileInfo {
                    id: "Default".into(),
                    name: "個人".into(),
                    email: Some("aoi@gmail.com".into()),
                }],
            },
        ];
        let (browser, profile) = find_by_email(&browsers, "aoi@contoso.com").unwrap();
        assert_eq!(
            (browser.id.as_str(), profile.id.as_str()),
            ("edge", "Profile 1")
        );
        let (browser, _) = find_by_email(&browsers, " AOI@gmail.com ").unwrap();
        assert_eq!(browser.id, "chrome");
        assert!(find_by_email(&browsers, "someone@icloud.com").is_none());
        assert!(find_by_email(&browsers, "").is_none());
    }

    #[test]
    fn launch_arguments_put_the_url_last() {
        assert_eq!(
            launch_args(Kind::Chromium, "Profile 2", "https://example.com/"),
            vec![
                "--profile-directory=Profile 2".to_string(),
                "https://example.com/".to_string()
            ]
        );
        assert_eq!(
            launch_args(Kind::Firefox, "仕事", "https://example.com/"),
            vec![
                "-P".to_string(),
                "仕事".to_string(),
                "https://example.com/".to_string()
            ]
        );
    }

    #[test]
    fn only_http_urls_are_opened_in_a_profile() {
        assert!(!open("mailto:a@example.com", None, Some("a@example.com")));
        assert!(!open(
            "file:///etc/passwd",
            Some(&LinkTarget {
                browser: "edge".into(),
                profile: "Default".into()
            }),
            None
        ));
    }
}
