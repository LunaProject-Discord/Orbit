//! デスクトップ版の Orbit から受け取るもの (接続先、ログイン、カレンダーの表示と色) と、内容の控え。
//! 書く側は src-tauri/src/widgets.rs。置き場所と形を変えるときは、両方を直す。
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::PathBuf;

use serde_json::{json, Value};
use windows::core::w;
use windows::Win32::Security::Credentials::{CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC};

use crate::cards::Kind;

/// 接続先とログイン。
pub struct Config {
    pub server_url: String,
    pub session_token: String,
}

fn local_app_data() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
}

/// Orbit の本体が書くフォルダー。
fn shared_dir() -> PathBuf {
    local_app_data()
        .join("jp.lunaproject.orbit")
        .join("widgets")
}

/// このプログラムが書くフォルダー (パッケージの LocalCache の中へ移される)。
pub fn own_dir() -> PathBuf {
    local_app_data().join("Orbit Widgets")
}

impl Config {
    /// Windows の資格情報マネージャーから読む。ログインしていなければ None。
    pub fn load() -> Option<Config> {
        let bytes = unsafe {
            let mut found: *mut CREDENTIALW = std::ptr::null_mut();
            CredReadW(
                w!("jp.lunaproject.orbit/widgets"),
                CRED_TYPE_GENERIC,
                None,
                &mut found,
            )
            .ok()?;
            let credential = &*found;
            let bytes = if credential.CredentialBlob.is_null() {
                Vec::new()
            } else {
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
                .to_vec()
            };
            CredFree(found.cast());
            bytes
        };
        let value: Value = serde_json::from_slice(&bytes).ok()?;
        let read = |key: &str| {
            let text = value[key].as_str()?.trim();
            (!text.is_empty()).then(|| text.to_owned())
        };
        Some(Config {
            server_url: read("serverUrl")?.trim_end_matches('/').to_owned(),
            session_token: read("sessionToken")?,
        })
    }

    /// 控えが、このログインのものかを見分ける印。
    fn fingerprint(&self) -> String {
        let mut hasher = DefaultHasher::new();
        (&self.server_url, &self.session_token).hash(&mut hasher);
        format!("{:016x}", hasher.finish())
    }
}

/// この端末でのカレンダーの表示と色。まだ伝わっていなければ null。
pub fn calendars() -> Value {
    std::fs::read(shared_dir().join("calendars.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or(Value::Null)
}

fn cache_file(kind: Kind) -> PathBuf {
    own_dir().join(match kind {
        Kind::Mail => "mail.json",
        Kind::Agenda => "agenda.json",
    })
}

/// 前に取得した内容 (応答、取得した時刻)。別のログインの控えは使わない。
pub fn cached(kind: Kind, config: &Config) -> Option<(Value, String)> {
    let bytes = std::fs::read(cache_file(kind)).ok()?;
    let mut saved: Value = serde_json::from_slice(&bytes).ok()?;
    if saved["owner"] != config.fingerprint() {
        return None;
    }
    let at = saved["at"].as_str()?.to_owned();
    Some((saved["response"].take(), at))
}

pub fn save(kind: Kind, config: &Config, response: &Value, at: &str) {
    let saved = json!({ "owner": config.fingerprint(), "at": at, "response": response });
    let _ = std::fs::create_dir_all(own_dir());
    let _ = std::fs::write(cache_file(kind), saved.to_string());
}

/// ログアウトしたら、控えを残さない。
pub fn forget() {
    for kind in [Kind::Mail, Kind::Agenda] {
        let _ = std::fs::remove_file(cache_file(kind));
    }
}
