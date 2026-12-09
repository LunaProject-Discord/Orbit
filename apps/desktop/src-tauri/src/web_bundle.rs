//! 画面の自動更新 (docs/app-update.md)。
//!
//! 画面 (apps/web の静的出力) は、ふだんはアプリに同梱したものを配信する。サーバーに新しい画面が
//! 配置されると、画面側 (apps/web/src/lib/app-update) が署名付きの一覧をこのモジュールに渡して、
//! ファイルの取得を頼む。取得したファイルは <アプリのデータフォルダ>/web-bundle/<版>/ に置き、
//! 次に起動したときからそこを配信する。
//!
//! 一覧の署名は、画面側だけでなくここでも確かめる (画面に不正なスクリプトが入り込んでも、署名の無い
//! 画面を取り込ませないため)。署名付きの一覧は web-bundle/<版>.manifest.json に残し、起動するときと
//! ファイルを配信するたびに、署名と SHA-256 を確かめ直す。端末の上でファイルを書き換えられていたら
//! その版は使わず、同梱の画面に戻す。配信の URL (tauri://localhost / http://tauri.localhost) は
//! 変わらないので、ログインの状態や IndexedDB はそのまま使える。
//!
//! 新しい版で起動して、画面から「問題なく起動した」(app_update_ready) と伝えられないまま終わったら、
//! 次に起動したときはその版を使わずに前の版へ戻す。アプリ本体の版が変わったら、取得した画面は消す
//! (新しいアプリには新しい画面が同梱されている)。

use std::borrow::Cow;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, AppHandle, Assets, Emitter, Manager, Runtime, State};

/// アプリ側の機能の版。画面から使うコマンドを足したら 1 増やし、
/// apps/web/app-update.json の minNativeApi も合わせる。
pub const NATIVE_API: u32 = 2;

/// 一覧の署名を確かめる公開鍵 (Ed25519、32 バイトの Base64)。ビルド時に渡す。
/// 無いビルドでは画面を更新しない。
const PUBLIC_KEY: Option<&str> = option_env!("ORBIT_APP_UPDATE_PUBLIC_KEY");

const STATE_FILE: &str = "state.json";
/// 署名付きの一覧の控え (web-bundle/<版>.manifest.json) の名前の終わり。
const MANIFEST_SUFFIX: &str = ".manifest.json";
const MAX_MANIFEST_BYTES: usize = 2 * 1024 * 1024;
const MAX_FILE_BYTES: u64 = 64 * 1024 * 1024;

/// 取得した画面の記録 (web-bundle/state.json)。
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct BundleState {
    /// この記録を作ったアプリ本体の版。
    native: String,
    /// 問題なく起動できた版。
    current: Option<String>,
    /// 取得済みで、次に起動したときに使う版。
    pending: Option<String>,
    /// いま試している版 (起動したが、まだ問題なく起動したと伝えられていない)。
    trying: Option<String>,
    /// 起動できなかった版。もう取得しない。
    bad: Vec<String>,
}

/// 起動するときに、どの版を配信するか決める。None は同梱の画面。
fn select(state: &mut BundleState, native: &str, exists: impl Fn(&str) -> bool) -> Option<String> {
    if state.native != native {
        *state = BundleState {
            native: native.to_owned(),
            ..Default::default()
        };
        return None;
    }
    // 前回試した版が、問題なく起動したと伝えられないまま終わった。
    if let Some(failed) = state.trying.take() {
        if !state.bad.contains(&failed) {
            state.bad.push(failed);
        }
    }
    if let Some(next) = state.pending.take() {
        if exists(&next) {
            state.trying = Some(next.clone());
            return Some(next);
        }
    }
    match state.current.clone() {
        Some(current) if exists(&current) => Some(current),
        _ => {
            state.current = None;
            None
        }
    }
}

fn is_version(value: &str) -> bool {
    value.len() == 14 && value.bytes().all(|b| b.is_ascii_digit())
}

/// 一覧のパス ("/" で始まり、"." や ".." を含まない) を、フォルダの中の相対パスにする。
fn relative_path(path: &str) -> Option<PathBuf> {
    let rest = path.strip_prefix('/')?;
    if rest.is_empty() || path.len() > 512 {
        return None;
    }
    let allowed = |c: char| c.is_ascii_alphanumeric() || "._-/@+~%()[]".contains(c);
    if !rest.chars().all(allowed) {
        return None;
    }
    let mut relative = PathBuf::new();
    for part in rest.split('/') {
        if part.is_empty() || part == "." || part == ".." {
            return None;
        }
        relative.push(part);
    }
    Some(relative)
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

fn public_key() -> Option<&'static str> {
    PUBLIC_KEY.map(str::trim).filter(|key| !key.is_empty())
}

/// 署名付きの一覧 ({ payload, signature })。payload は一覧の JSON の文字列。
#[derive(Deserialize)]
struct Envelope {
    payload: String,
    signature: String,
}

/// 一覧の中身 (apps/web/scripts/app-update-manifest.mjs が作る)。
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    format: u32,
    version: String,
    min_native_api: u32,
    files: Vec<BundleFile>,
}

/// 一覧の署名 (Ed25519) を公開鍵で確かめてから、中身を返す。
fn verify_manifest(text: &str, public_key: &str) -> Result<Manifest, String> {
    use base64::Engine as _;
    const INVALID: &str = "更新の情報を読み取れませんでした。";
    const SIGNATURE: &str = "更新の署名が正しくありません。";
    if text.len() > MAX_MANIFEST_BYTES {
        return Err(INVALID.to_owned());
    }
    let envelope: Envelope = serde_json::from_str(text).map_err(|_| INVALID.to_owned())?;
    let decode = |value: &str| base64::engine::general_purpose::STANDARD.decode(value.trim());
    let key = decode(public_key).map_err(|_| SIGNATURE.to_owned())?;
    let signature = decode(&envelope.signature).map_err(|_| SIGNATURE.to_owned())?;
    if key.len() != 32 || signature.len() != 64 {
        return Err(SIGNATURE.to_owned());
    }
    ring::signature::UnparsedPublicKey::new(&ring::signature::ED25519, &key)
        .verify(envelope.payload.as_bytes(), &signature)
        .map_err(|_| SIGNATURE.to_owned())?;

    let manifest: Manifest =
        serde_json::from_str(&envelope.payload).map_err(|_| INVALID.to_owned())?;
    if manifest.format != 1 || !is_version(&manifest.version) {
        return Err(INVALID.to_owned());
    }
    let mut seen = HashSet::new();
    for file in &manifest.files {
        let hex = file.sha256.len() == 64
            && file
                .sha256
                .bytes()
                .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b));
        if relative_path(&file.path).is_none()
            || !hex
            || file.size > MAX_FILE_BYTES
            || !seen.insert(file.path.as_str())
        {
            return Err(format!("{}: 一覧の内容が正しくありません", file.path));
        }
    }
    if !seen.contains("/index.html") {
        return Err("一覧に index.html がありません。".to_owned());
    }
    Ok(manifest)
}

fn manifest_file(root: &Path, version: &str) -> PathBuf {
    root.join(format!("{version}{MANIFEST_SUFFIX}"))
}

/// 取得済みの版を確かめる。控えてある一覧の署名を確かめ、一覧のすべてのファイルが
/// SHA-256 のとおりに置かれていれば、パスと SHA-256 の対応を返す。
/// 書き換えられている、欠けている、一覧が無い (署名を確かめる前のアプリが取得した) ものは None。
fn verified_files(
    root: &Path,
    version: &str,
    public_key: Option<&str>,
) -> Option<HashMap<String, String>> {
    if !is_version(version) {
        return None;
    }
    let text = std::fs::read_to_string(manifest_file(root, version)).ok()?;
    let manifest = verify_manifest(&text, public_key?).ok()?;
    if manifest.version != version {
        return None;
    }
    let dir = root.join(version);
    let mut files = HashMap::with_capacity(manifest.files.len());
    for file in manifest.files {
        let bytes = std::fs::read(dir.join(relative_path(&file.path)?)).ok()?;
        if sha256_hex(&bytes) != file.sha256 {
            return None;
        }
        files.insert(file.path, file.sha256);
    }
    Some(files)
}

/// アプリの中で共有する、画面の更新の状態。
pub struct WebBundles {
    root: PathBuf,
    native: String,
    /// この起動で配信している版。None は同梱の画面。
    serving: Option<String>,
    state: Mutex<BundleState>,
    downloading: AtomicBool,
}

impl WebBundles {
    fn dir(&self, version: &str) -> PathBuf {
        self.root.join(version)
    }

    fn save(&self, state: &BundleState) -> Result<(), String> {
        let text = serde_json::to_vec_pretty(state).map_err(|e| e.to_string())?;
        let temp = self.root.join(format!("{STATE_FILE}.tmp"));
        std::fs::create_dir_all(&self.root).map_err(|e| e.to_string())?;
        std::fs::write(&temp, text).map_err(|e| e.to_string())?;
        std::fs::rename(&temp, self.root.join(STATE_FILE)).map_err(|e| e.to_string())
    }

    /// 記録に無い版のフォルダ (古い版、取得の途中で止まったもの) を消す。
    fn clean(&self, state: &BundleState) {
        let keep: HashSet<&str> = [
            state.current.as_deref(),
            state.pending.as_deref(),
            state.trying.as_deref(),
            self.serving.as_deref(),
        ]
        .into_iter()
        .flatten()
        .collect();
        let Ok(entries) = std::fs::read_dir(&self.root) else {
            return;
        };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.path().is_dir() {
                if !keep.contains(name.as_str()) {
                    let _ = std::fs::remove_dir_all(entry.path());
                }
            } else if let Some(version) = name.strip_suffix(MANIFEST_SUFFIX) {
                if !keep.contains(version) {
                    let _ = std::fs::remove_file(entry.path());
                }
            }
        }
    }
}

fn load_state(root: &Path) -> BundleState {
    std::fs::read(root.join(STATE_FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// 同梱の画面 (generate_context! が埋め込んだもの) を包み、取得した版があればそちらを配信する。
pub struct OverlayAssets<R: Runtime> {
    embedded: Box<dyn Assets<R>>,
    serving: OnceLock<Option<ServingBundle>>,
}

/// 配信している、取得済みの版。
struct ServingBundle {
    dir: PathBuf,
    /// 署名を確かめた一覧の、パス ("/index.html" など) と SHA-256。
    files: HashMap<String, String>,
}

impl ServingBundle {
    /// 一覧にあり、中身が SHA-256 のとおりのファイルだけを返す。
    fn read(&self, key: &str) -> Option<Vec<u8>> {
        let expected = self.files.get(key)?;
        let bytes = std::fs::read(self.dir.join(relative_path(key)?)).ok()?;
        (sha256_hex(&bytes) == *expected).then_some(bytes)
    }
}

impl<R: Runtime> OverlayAssets<R> {
    pub fn new(embedded: Box<dyn Assets<R>>) -> Self {
        Self {
            embedded,
            serving: OnceLock::new(),
        }
    }
}

impl<R: Runtime> Assets<R> for OverlayAssets<R> {
    fn setup(&self, app: &App<R>) {
        let root = app
            .path()
            .app_data_dir()
            .map(|dir| dir.join("web-bundle"))
            .unwrap_or_else(|_| PathBuf::from("web-bundle"));
        let native = app.package_info().version.to_string();
        let mut state = load_state(&root);
        // 使う版は、署名と中身を確かめられたものだけ (書き換えられていたら同梱の画面に戻す)。
        let verified = std::cell::RefCell::new(HashMap::new());
        let serving = select(&mut state, &native, |version| {
            match verified_files(&root, version, public_key()) {
                Some(files) => {
                    verified.borrow_mut().insert(version.to_owned(), files);
                    true
                }
                None => false,
            }
        });
        let mut verified = verified.into_inner();
        let bundles = WebBundles {
            root,
            native,
            serving: serving.clone(),
            state: Mutex::new(BundleState::default()),
            downloading: AtomicBool::new(false),
        };
        let _ = bundles.save(&state);
        bundles.clean(&state);
        *bundles.state.lock().expect("state") = state;
        let _ = self.serving.set(serving.and_then(|version| {
            Some(ServingBundle {
                dir: bundles.dir(&version),
                files: verified.remove(&version)?,
            })
        }));
        app.manage(bundles);
        self.embedded.setup(app);
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        match self.serving.get() {
            // 取得した版を使うときは、同梱の画面と混ぜない (版の違うファイルが混ざると壊れる)。
            // 起動したあとに書き換えられたファイルも配信しないよう、読むたびに SHA-256 を確かめる。
            Some(Some(bundle)) => bundle.read(key.as_ref()).map(Cow::Owned),
            _ => self.embedded.get(key),
        }
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(html_path)
    }
}

/// 同梱の画面を取り出すあいだだけ入れておく、中身の無い置き場。
pub struct Empty;

impl<R: Runtime> Assets<R> for Empty {
    fn get(&self, _key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

// ---- 画面から呼ぶコマンド ----

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
    native_version: String,
    native_api: u32,
    public_key: Option<String>,
    running: Option<String>,
    pending: Option<String>,
}

#[tauri::command]
pub fn app_update_info(bundles: State<'_, WebBundles>) -> Result<UpdateInfo, String> {
    let state = bundles.state.lock().map_err(|e| e.to_string())?;
    Ok(UpdateInfo {
        native_version: bundles.native.clone(),
        native_api: NATIVE_API,
        public_key: public_key().map(str::to_owned),
        running: bundles.serving.clone(),
        pending: state.pending.clone(),
    })
}

/// 取得してよい URL か。https だけ (同じ端末での確認用に、localhost の http は許す)。
fn allowed_url(url: &str) -> Result<reqwest::Url, String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "URL の形が正しくありません。".to_owned())?;
    let local = matches!(parsed.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    match parsed.scheme() {
        "https" => Ok(parsed),
        "http" if local => Ok(parsed),
        _ => Err("https の URL だけを使えます。".to_owned()),
    }
}

/// 一覧のファイルの URL。base (末尾は /) からの相対で組み立てる
/// (パスは "/" で始まるので、そのまま join するとサーバーの直下を指してしまう)。
fn file_url(base: &reqwest::Url, path: &str) -> Result<reqwest::Url, String> {
    let mut base = base.clone();
    if !base.path().ends_with('/') {
        let with_slash = format!("{}/", base.path());
        base.set_path(&with_slash);
    }
    base.join(path.trim_start_matches('/'))
        .map_err(|e| e.to_string())
}

fn client() -> Result<reqwest::Client, String> {
    if rustls::crypto::CryptoProvider::get_default().is_none() {
        let _ = rustls::crypto::ring::default_provider().install_default();
    }
    reqwest::Client::builder()
        // 転送先も https だけにする (転送で http の内部のアドレスへ向けさせない)。
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() >= 5 || attempt.url().scheme() != "https" {
                attempt.stop()
            } else {
                attempt.follow()
            }
        }))
        .connect_timeout(Duration::from_secs(15))
        .timeout(Duration::from_secs(120))
        .build()
        .map_err(|e| e.to_string())
}

async fn fetch(client: &reqwest::Client, url: reqwest::Url, limit: u64) -> Result<Vec<u8>, String> {
    let response = client
        .get(url.clone())
        .header("Cache-Control", "no-cache")
        .send()
        .await
        .map_err(|e| format!("{url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("{url}: {}", response.status()));
    }
    if response
        .content_length()
        .is_some_and(|length| length > limit)
    {
        return Err(format!("{url}: 大きすぎます"));
    }
    let bytes = response.bytes().await.map_err(|e| format!("{url}: {e}"))?;
    if bytes.len() as u64 > limit {
        return Err(format!("{url}: 大きすぎます"));
    }
    Ok(bytes.to_vec())
}

#[tauri::command]
pub async fn app_update_fetch_manifest(url: String) -> Result<String, String> {
    let url = allowed_url(&url)?;
    let bytes = fetch(&client()?, url, MAX_MANIFEST_BYTES as u64).await?;
    String::from_utf8(bytes).map_err(|_| "一覧を読み取れませんでした。".to_owned())
}

#[derive(Debug, Deserialize)]
pub struct BundleFile {
    path: String,
    sha256: String,
    size: u64,
}

struct DownloadGuard<'a>(&'a AtomicBool);

impl Drop for DownloadGuard<'_> {
    fn drop(&mut self) {
        self.0.store(false, Ordering::SeqCst);
    }
}

/// 画面の取得の進み具合を送るイベント (apps/web/src/lib/app-update/native.ts と合わせる)。
const PROGRESS_EVENT: &str = "app-update://progress";
/// 進み具合を送る間隔。
const PROGRESS_INTERVAL: Duration = Duration::from_millis(100);

#[derive(Clone, Serialize)]
struct DownloadProgress {
    version: String,
    done: u64,
    total: u64,
}

/// 署名付きの一覧 (manifest) のファイルを用意する。署名はここでも確かめ、取得元とファイルの一覧は
/// 画面から渡されたものを信じない。中身が同じファイルは、いま配信している画面 (同梱、または取得済み) から
/// 写し、変わったものだけをサーバーから取得する。すべて SHA-256 を確かめる。
/// 進み具合は PROGRESS_EVENT で画面へ送る。
#[tauri::command]
pub async fn app_update_download<R: Runtime>(
    app: AppHandle<R>,
    bundles: State<'_, WebBundles>,
    version: String,
    base_url: String,
    manifest: Option<String>,
) -> Result<(), String> {
    if !is_version(&version) {
        return Err("版の形が正しくありません。".to_owned());
    }
    let key = public_key().ok_or("このビルドでは、画面の自動更新は無効です。")?;
    // 署名付きの一覧を渡さない画面 (この確認より前の版) からは取得しない。
    let manifest_text = manifest.ok_or("更新の署名を確かめられませんでした。")?;
    let manifest = verify_manifest(&manifest_text, key)?;
    if manifest.version != version {
        return Err("版が一覧と一致しません。".to_owned());
    }
    if manifest.min_native_api > NATIVE_API {
        return Err("アプリ本体の更新が必要です。".to_owned());
    }
    let files = manifest.files;
    {
        let state = bundles.state.lock().map_err(|e| e.to_string())?;
        if state.bad.contains(&version) {
            return Err("この版は前に起動できなかったので使いません。".to_owned());
        }
        if state.pending.as_deref() == Some(version.as_str()) {
            return Ok(());
        }
        // 署名のある古い一覧を使って、前の画面へ戻させない。
        let newest = [bundles.serving.as_deref(), state.pending.as_deref()]
            .into_iter()
            .flatten()
            .max();
        if newest.is_some_and(|newest| version.as_str() <= newest) {
            return Err("いまの画面より新しい版ではありません。".to_owned());
        }
    }
    let base = allowed_url(&base_url)?;
    if bundles.downloading.swap(true, Ordering::SeqCst) {
        return Err("ほかの取得が進んでいます。".to_owned());
    }
    let _guard = DownloadGuard(&bundles.downloading);

    let temp = bundles.root.join(format!(".tmp-{version}"));
    let _ = std::fs::remove_dir_all(&temp);
    std::fs::create_dir_all(&temp).map_err(|e| e.to_string())?;
    let result = async {
        let client = client()?;
        let resolver = app.asset_resolver();
        // 進み具合 (一覧の大きさの合計に対する、済んだファイルの大きさ) を画面へ送る。
        let total: u64 = files.iter().map(|file| file.size).sum();
        let mut done: u64 = 0;
        let mut last_sent: Option<Instant> = None;
        let mut send_progress = |done: u64, force: bool| {
            if force || !last_sent.is_some_and(|at| at.elapsed() < PROGRESS_INTERVAL) {
                last_sent = Some(Instant::now());
                let _ = app.emit(
                    PROGRESS_EVENT,
                    DownloadProgress {
                        version: version.clone(),
                        done,
                        total,
                    },
                );
            }
        };
        send_progress(0, true);
        for file in &files {
            let relative = relative_path(&file.path)
                .ok_or_else(|| format!("{}: パスが正しくありません", file.path))?;
            let reused = resolver
                .get(file.path.clone())
                .map(|asset| asset.bytes)
                .filter(|bytes| sha256_hex(bytes) == file.sha256);
            let bytes = match reused {
                Some(bytes) => bytes,
                None => {
                    let url = file_url(&base, &file.path)?;
                    let bytes = fetch(&client, url, MAX_FILE_BYTES).await?;
                    if sha256_hex(&bytes) != file.sha256 {
                        return Err(format!("{}: 内容が一覧と一致しません", file.path));
                    }
                    bytes
                }
            };
            let target = temp.join(relative);
            if let Some(parent) = target.parent() {
                std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            std::fs::write(&target, bytes).map_err(|e| e.to_string())?;
            done += file.size;
            send_progress(done, done == total);
        }
        Ok(())
    }
    .await;
    if let Err(error) = result {
        let _ = std::fs::remove_dir_all(&temp);
        return Err(error);
    }

    let target = bundles.dir(&version);
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&temp, &target).map_err(|e| e.to_string())?;
    // 次に起動したときに署名と中身を確かめ直せるよう、署名付きの一覧を残す。
    std::fs::write(manifest_file(&bundles.root, &version), manifest_text)
        .map_err(|e| e.to_string())?;
    let mut state = bundles.state.lock().map_err(|e| e.to_string())?;
    state.pending = Some(version);
    bundles.save(&state)?;
    bundles.clean(&state);
    Ok(())
}

/// 画面が問題なく起動した。試している版なら、これからはその版を使う。
#[tauri::command]
pub fn app_update_ready(bundles: State<'_, WebBundles>) -> Result<(), String> {
    let mut state = bundles.state.lock().map_err(|e| e.to_string())?;
    if state.trying.is_some() && state.trying == bundles.serving {
        state.current = state.trying.take();
        bundles.save(&state)?;
        bundles.clean(&state);
    }
    Ok(())
}

/// 取得済みの版に切り替えるため、アプリを再起動する。
/// 再起動の前に、開いているウィンドウと画面を書き残し、起動し直したら元どおりに開く (src/session.rs)。
#[tauri::command]
pub async fn app_update_apply(
    app: AppHandle,
    bundles: State<'_, WebBundles>,
) -> Result<(), String> {
    let pending = bundles
        .state
        .lock()
        .map_err(|e| e.to_string())?
        .pending
        .is_some();
    if !pending {
        return Err("切り替える版がありません。".to_owned());
    }
    crate::session::prepare_restart_async(&app).await;
    app.restart();
}

#[cfg(test)]
mod tests {
    use super::*;

    fn state(native: &str) -> BundleState {
        BundleState {
            native: native.to_owned(),
            ..Default::default()
        }
    }

    #[test]
    fn 取得済みの版を試し_問題なければ使い続ける() {
        let mut s = state("0.1.0");
        s.pending = Some("20261125000000".into());
        assert_eq!(
            select(&mut s, "0.1.0", |_| true).as_deref(),
            Some("20261125000000")
        );
        assert_eq!(s.trying.as_deref(), Some("20261125000000"));
        assert_eq!(s.pending, None);
        // 問題なく起動した (app_update_ready) あとは current になる。
        s.current = s.trying.take();
        assert_eq!(
            select(&mut s, "0.1.0", |_| true).as_deref(),
            Some("20261125000000")
        );
    }

    #[test]
    fn 起動できなかった版は使わず_前の版に戻す() {
        let mut s = state("0.1.0");
        s.current = Some("20261124000000".into());
        s.trying = Some("20261125000000".into());
        assert_eq!(
            select(&mut s, "0.1.0", |_| true).as_deref(),
            Some("20261124000000")
        );
        assert_eq!(s.bad, vec!["20261125000000".to_owned()]);
        assert_eq!(s.trying, None);
    }

    #[test]
    fn アプリ本体の版が変わったら同梱の画面に戻す() {
        let mut s = state("0.1.0");
        s.current = Some("20261124000000".into());
        assert_eq!(select(&mut s, "0.2.0", |_| true), None);
        assert_eq!(s, state("0.2.0"));
    }

    #[test]
    fn フォルダが無い版は使わない() {
        let mut s = state("0.1.0");
        s.current = Some("20261124000000".into());
        s.pending = Some("20261125000000".into());
        assert_eq!(select(&mut s, "0.1.0", |_| false), None);
        assert_eq!(s.current, None);
    }

    #[test]
    fn フォルダの外を指すパスは使わない() {
        assert_eq!(
            relative_path("/index.html"),
            Some(PathBuf::from("index.html"))
        );
        assert_eq!(
            relative_path("/_next/static/a.js"),
            Some(["_next", "static", "a.js"].iter().collect())
        );
        assert_eq!(relative_path("index.html"), None);
        assert_eq!(relative_path("/../a"), None);
        assert_eq!(relative_path("/a//b"), None);
        assert_eq!(relative_path("/a\\b"), None);
        assert_eq!(relative_path("/C:/a"), None);
    }

    #[test]
    fn ファイルの_url_は取得元の下に組み立てる() {
        let base = reqwest::Url::parse("https://orbit.example.com/app-update/files/").unwrap();
        assert_eq!(
            file_url(&base, "/_next/static/a.js").unwrap().as_str(),
            "https://orbit.example.com/app-update/files/_next/static/a.js"
        );
        let no_slash = reqwest::Url::parse("https://orbit.example.com/app-update/files").unwrap();
        assert_eq!(
            file_url(&no_slash, "/index.html").unwrap().as_str(),
            "https://orbit.example.com/app-update/files/index.html"
        );
    }

    /// テスト用の鍵で署名した一覧と、その公開鍵 (Base64)。
    fn signed(payload: &str) -> (String, String) {
        use base64::Engine as _;
        use ring::signature::KeyPair as _;
        let b64 = base64::engine::general_purpose::STANDARD;
        let pair = ring::signature::Ed25519KeyPair::from_seed_unchecked(&[7; 32]).unwrap();
        let text = serde_json::json!({
            "payload": payload,
            "signature": b64.encode(pair.sign(payload.as_bytes())),
        })
        .to_string();
        (text, b64.encode(pair.public_key().as_ref()))
    }

    fn payload(version: &str, files: &[(&str, &[u8])]) -> String {
        let files: Vec<_> = files
            .iter()
            .map(|(path, bytes)| {
                serde_json::json!({ "path": path, "sha256": sha256_hex(bytes), "size": bytes.len() })
            })
            .collect();
        serde_json::json!({
            "format": 1,
            "version": version,
            "builtAt": "2026-12-08T00:00:00Z",
            "minNativeApi": 2,
            "files": files,
        })
        .to_string()
    }

    #[test]
    fn 署名の正しい一覧だけを受け取る() {
        let (text, key) = signed(&payload("20261208000000", &[("/index.html", b"a")]));
        let manifest = verify_manifest(&text, &key).unwrap();
        assert_eq!(manifest.version, "20261208000000");
        assert_eq!(manifest.files.len(), 1);

        // 中身を書き換えた一覧、ほかの鍵で署名した一覧は受け取らない。
        let forged = text.replace("20261208000000", "20261209000000");
        assert!(verify_manifest(&forged, &key).is_err());
        use base64::Engine as _;
        let other = base64::engine::general_purpose::STANDARD.encode([9u8; 32]);
        assert!(verify_manifest(&text, &other).is_err());
        assert!(verify_manifest("{}", &key).is_err());
    }

    #[test]
    fn 署名が正しくても_フォルダの外を指す一覧は受け取らない() {
        let (text, key) = signed(&payload(
            "20261208000000",
            &[("/index.html", b"a"), ("/../evil.js", b"b")],
        ));
        assert!(verify_manifest(&text, &key).is_err());
        let (text, key) = signed(&payload("20261208000000", &[("/a.js", b"a")]));
        assert!(verify_manifest(&text, &key).is_err());
    }

    #[test]
    fn 書き換えられた画面は使わない() {
        let version = "20261208000000";
        let root =
            std::env::temp_dir().join(format!("orbit-web-bundle-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let dir = root.join(version);
        std::fs::create_dir_all(dir.join("_next")).unwrap();
        std::fs::write(dir.join("index.html"), b"<html>").unwrap();
        std::fs::write(dir.join("_next/a.js"), b"ok()").unwrap();
        let (text, key) = signed(&payload(
            version,
            &[("/index.html", b"<html>"), ("/_next/a.js", b"ok()")],
        ));

        // 一覧の控えが無い (署名を確かめる前のアプリが取得した) 版は使わない。
        assert!(verified_files(&root, version, Some(&key)).is_none());
        std::fs::write(manifest_file(&root, version), &text).unwrap();
        let files = verified_files(&root, version, Some(&key)).unwrap();
        assert_eq!(files.len(), 2);
        // 公開鍵の無いビルド、ほかの版の一覧では使わない。
        assert!(verified_files(&root, version, None).is_none());
        std::fs::write(manifest_file(&root, "20261209000000"), &text).unwrap();
        assert!(verified_files(&root, "20261209000000", Some(&key)).is_none());

        // 配信するときも、一覧に無いファイルと、書き換えられたファイルは返さない。
        let bundle = ServingBundle {
            dir: dir.clone(),
            files,
        };
        assert_eq!(bundle.read("/_next/a.js").as_deref(), Some(&b"ok()"[..]));
        std::fs::write(dir.join("extra.js"), b"x").unwrap();
        assert!(bundle.read("/extra.js").is_none());
        std::fs::write(dir.join("_next/a.js"), b"evil()").unwrap();
        assert!(bundle.read("/_next/a.js").is_none());
        // 次に起動したときは、その版ごと使わない。
        assert!(verified_files(&root, version, Some(&key)).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn 版の形() {
        assert!(is_version("20261125000000"));
        assert!(!is_version("2026112500000"));
        assert!(!is_version("../../../etc"));
    }
}
