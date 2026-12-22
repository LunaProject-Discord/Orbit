//! Windows 11 のウィジェット (apps/desktop/windows-widgets) への橋渡し。Windows だけ。
//!
//! ウィジェットの内容は別のプログラム (orbit-widgets.exe) がサーバーから取得する。Orbit を開いていなくても
//! 動くので、画面が持っているものをここで渡しておく。
//! - 接続先とログイン: Windows の資格情報マネージャー (jp.lunaproject.orbit/widgets)。ログアウトで消す。
//! - カレンダーの表示と色 (端末ごとに覚えていてサーバーは知らない): アプリのフォルダーの widgets\calendars.json。
//!
//! 読む側は windows-widgets/src/config.rs。置き場所と形を変えるときは、両方を直す。
//!
//! ウィジェット ボードに載るには、パッケージ (ID だけの MSIX) の登録が要る。インストーラーではなく、
//! アプリの起動のたびに裏で確かめて登録する (登録できない PC でも、アプリはふつうに使える)。

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

/// カレンダーごとの表示と色 (apps/web の WidgetCalendar)。
#[derive(Serialize, Deserialize)]
pub(crate) struct WidgetCalendar {
    id: String,
    visible: bool,
    color: String,
}

/// 接続先とログインを渡す。ログアウトしたら session_token を空にして呼ぶ。
#[tauri::command]
pub(crate) async fn publish_widget_session(
    app: AppHandle,
    server_url: String,
    session_token: String,
) -> Result<(), String> {
    platform::publish_session(&app, &server_url, &session_token)
}

/// この端末でのカレンダーの表示と色を渡す。
#[tauri::command]
pub(crate) async fn set_widget_calendars(
    app: AppHandle,
    calendars: Vec<WidgetCalendar>,
) -> Result<(), String> {
    platform::set_calendars(&app, &calendars)
}

/// 必要なら、ウィジェットのパッケージを裏で登録する。
pub(crate) fn register(app: &AppHandle) {
    platform::register(app);
}

/// アンインストーラーが本体をこの引数で起動して、パッケージの登録と渡したログインを消す (windows/orbit.nsh)。
pub(crate) const UNREGISTER_ARG: &str = "--unregister-widgets";

pub(crate) fn unregister() {
    platform::unregister();
}

#[cfg(not(windows))]
mod platform {
    use super::{AppHandle, WidgetCalendar};

    pub(super) fn publish_session(_: &AppHandle, _: &str, _: &str) -> Result<(), String> {
        Ok(())
    }

    pub(super) fn set_calendars(_: &AppHandle, _: &[WidgetCalendar]) -> Result<(), String> {
        Ok(())
    }

    pub(super) fn register(_: &AppHandle) {}

    pub(super) fn unregister() {}
}

#[cfg(windows)]
mod platform {
    use std::path::{Path, PathBuf};
    use std::sync::Mutex;

    use tauri::Manager;
    use windows::core::{w, Error, IUnknown, Result as WinResult, GUID, HSTRING, PCWSTR, PWSTR};
    use windows::ApplicationModel::Package;
    use windows::Foundation::Metadata::ApiInformation;
    use windows::Foundation::Uri;
    use windows::Management::Deployment::{
        AddPackageOptions, DeploymentResult, PackageManager, RegisterPackageOptions,
    };
    use windows::Win32::Foundation::ERROR_NOT_FOUND;
    use windows::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE,
        CRED_TYPE_GENERIC,
    };
    use windows::Win32::System::Com::{
        CoCreateInstance, CoInitializeEx, CLSCTX_LOCAL_SERVER, COINIT_MULTITHREADED,
    };

    use super::{AppHandle, WidgetCalendar};

    /// アンインストーラー (windows/orbit.nsh) でも消す。
    const CREDENTIAL: PCWSTR = w!("jp.lunaproject.orbit/widgets");
    /// windows-widgets/package/AppxManifest.xml の Identity の Name と ClassId。
    const PACKAGE_NAME: &str = "LunaProject.OrbitWidgets";
    const CLSID_PROVIDER: GUID = GUID::from_u128(0x4bc75d92f2ad4102b8a2269eb9518000);
    /// ウィジェット ボードのある Windows 11 (最初の版) の UniversalApiContract の版。
    const WINDOWS_11_CONTRACT: u16 = 14;

    /// どのウィンドウの画面からも呼ばれるので、順に処理する。
    static WRITING: Mutex<()> = Mutex::new(());

    fn text(error: impl std::fmt::Display) -> String {
        error.to_string()
    }

    pub(super) fn publish_session(
        app: &AppHandle,
        server_url: &str,
        session_token: &str,
    ) -> Result<(), String> {
        let _writing = WRITING.lock().unwrap_or_else(|error| error.into_inner());
        if session_token.is_empty() {
            // 前の利用者のカレンダーの設定も残さない。
            if let Ok(path) = calendars_file(app) {
                let _ = std::fs::remove_file(path);
            }
            if delete_credential().map_err(text)? {
                refresh();
            }
            return Ok(());
        }
        let value = serde_json::json!({ "serverUrl": server_url, "sessionToken": session_token })
            .to_string();
        if read_credential().as_deref() != Some(value.as_bytes()) {
            write_credential(value.as_bytes()).map_err(text)?;
            refresh();
        }
        Ok(())
    }

    pub(super) fn set_calendars(
        app: &AppHandle,
        calendars: &[WidgetCalendar],
    ) -> Result<(), String> {
        let _writing = WRITING.lock().unwrap_or_else(|error| error.into_inner());
        let path = calendars_file(app)?;
        let value = serde_json::to_vec(calendars).map_err(text)?;
        if std::fs::read(&path).is_ok_and(|saved| saved == value) {
            return Ok(());
        }
        if let Some(dir) = path.parent() {
            std::fs::create_dir_all(dir).map_err(text)?;
        }
        std::fs::write(&path, value).map_err(text)?;
        refresh();
        Ok(())
    }

    fn shared_dir(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(app
            .path()
            .app_local_data_dir()
            .map_err(text)?
            .join("widgets"))
    }

    fn calendars_file(app: &AppHandle) -> Result<PathBuf, String> {
        Ok(shared_dir(app)?.join("calendars.json"))
    }

    fn read_credential() -> Option<Vec<u8>> {
        unsafe {
            let mut found: *mut CREDENTIALW = std::ptr::null_mut();
            CredReadW(CREDENTIAL, CRED_TYPE_GENERIC, None, &mut found).ok()?;
            let credential = &*found;
            let value = (!credential.CredentialBlob.is_null()).then(|| {
                std::slice::from_raw_parts(
                    credential.CredentialBlob,
                    credential.CredentialBlobSize as usize,
                )
                .to_vec()
            });
            CredFree(found.cast());
            value
        }
    }

    fn write_credential(value: &[u8]) -> WinResult<()> {
        let mut value = value.to_vec();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            // 書き換えない (Windows の宣言の都合で PWSTR)。
            TargetName: PWSTR(CREDENTIAL.0.cast_mut()),
            CredentialBlobSize: value.len() as u32,
            CredentialBlob: value.as_mut_ptr(),
            // この PC にだけ置く (ドメインのほかの PC へ持ち出さない)。
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }
    }

    /// 消したら true、もともと無ければ false。
    fn delete_credential() -> WinResult<bool> {
        match unsafe { CredDeleteW(CREDENTIAL, CRED_TYPE_GENERIC, None) } {
            Ok(()) => Ok(true),
            Err(error) if error.code() == ERROR_NOT_FOUND.to_hresult() => Ok(false),
            Err(error) => Err(error),
        }
    }

    /// ウィジェットに描き直しを頼む。COM で起動するだけで描き直す (windows-widgets/src/provider.rs)。
    /// 登録していなければ何も起きない。起動を待たないよう、別のスレッドで行う。
    fn refresh() {
        std::thread::spawn(|| unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let _ = CoCreateInstance::<_, IUnknown>(&CLSID_PROVIDER, None, CLSCTX_LOCAL_SERVER);
        });
    }

    pub(super) fn register(app: &AppHandle) {
        // インストーラーが置く場所。開発中は無いので何もしない。
        let Some(dir) = std::env::current_exe()
            .ok()
            .and_then(|exe| Some(exe.parent()?.join("widgets")))
            .filter(|dir| dir.join("package").join("AppxManifest.xml").is_file())
        else {
            return;
        };
        let app = app.clone();
        std::thread::spawn(move || {
            let result = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }
                .ok()
                .and_then(|()| register_package(&dir));
            let line = match result {
                Ok(done) => done.to_owned(),
                Err(error) => format!("登録できませんでした: {error}"),
            };
            // 画面には出さない。ウィジェットが一覧に出ないときに、理由をここで調べる。
            if let Ok(dir) = shared_dir(&app) {
                let _ = std::fs::create_dir_all(&dir);
                let _ = std::fs::write(dir.join("registration.txt"), line);
            }
        });
    }

    fn register_package(dir: &Path) -> WinResult<&'static str> {
        if !ApiInformation::IsApiContractPresentByMajor(
            &HSTRING::from("Windows.Foundation.UniversalApiContract"),
            WINDOWS_11_CONTRACT,
        )? {
            return Ok("この Windows にはウィジェットがありません");
        }
        let manifest_path = dir.join("package").join("AppxManifest.xml");
        let manifest = std::fs::read_to_string(&manifest_path).map_err(Error::from)?;
        let version = identity_version(&manifest).ok_or_else(Error::empty)?;
        let manager = PackageManager::new()?;
        for package in installed(&manager)? {
            let current = package.Id()?.Version()?;
            // 別の場所へ入れ直したときは、同じ版でも登録し直す。
            let here = package.EffectiveExternalPath().is_ok_and(|path| {
                path.to_string()
                    .eq_ignore_ascii_case(&dir.to_string_lossy())
            });
            let current = (
                current.Major,
                current.Minor,
                current.Build,
                current.Revision,
            );
            if current == version && here {
                return Ok("登録済みです");
            }
        }
        // 先に登録を外すと、置いてあるウィジェットがウィジェット ボードから消える。まず上から登録し、
        // できないとき (署名のしかたが変わったときなど) だけ外してからやり直す。
        add_package(&manager, dir, &manifest_path).or_else(|error| {
            if installed(&manager)?.is_empty() {
                return Err(error);
            }
            remove_packages(&manager)?;
            add_package(&manager, dir, &manifest_path)
        })
    }

    fn add_package(
        manager: &PackageManager,
        dir: &Path,
        manifest_path: &Path,
    ) -> WinResult<&'static str> {
        let external = file_uri(dir)?;
        let msix = dir.join("orbit-widgets.msix");
        if msix.is_file() {
            let options = AddPackageOptions::new()?;
            options.SetExternalLocationUri(&external)?;
            options.SetForceTargetAppShutdown(true)?;
            options.SetForceUpdateFromAnyVersion(true)?;
            check(
                manager
                    .AddPackageByUriAsync(&file_uri(&msix)?, &options)?
                    .join()?,
            )?;
            return Ok("登録しました");
        }
        // 署名したパッケージが無い版。Windows の「開発者モード」がオンの PC でだけ登録できる。
        let options = RegisterPackageOptions::new()?;
        options.SetExternalLocationUri(&external)?;
        options.SetForceTargetAppShutdown(true)?;
        options.SetForceUpdateFromAnyVersion(true)?;
        options.SetDeveloperMode(true)?;
        check(
            manager
                .RegisterPackageByUriAsync(&file_uri(manifest_path)?, &options)?
                .join()?,
        )?;
        Ok("登録しました (開発者モード)")
    }

    /// 今の利用者に登録してある、ウィジェットのパッケージ。
    fn installed(manager: &PackageManager) -> WinResult<Vec<Package>> {
        let mut found = Vec::new();
        for package in manager.FindPackagesByUserSecurityId(&HSTRING::new())? {
            if package.Id()?.Name()? == PACKAGE_NAME {
                found.push(package);
            }
        }
        Ok(found)
    }

    fn remove_packages(manager: &PackageManager) -> WinResult<()> {
        for package in installed(manager)? {
            check(
                manager
                    .RemovePackageAsync(&package.Id()?.FullName()?)?
                    .join()?,
            )?;
        }
        Ok(())
    }

    pub(super) fn unregister() {
        let _ = delete_credential();
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
        let _ = PackageManager::new().and_then(|manager| remove_packages(&manager));
    }

    fn check(result: DeploymentResult) -> WinResult<()> {
        let code = result.ExtendedErrorCode()?;
        if code.is_err() {
            return Err(Error::new(code, result.ErrorText()?.to_string()));
        }
        Ok(())
    }

    fn file_uri(path: &Path) -> WinResult<Uri> {
        let url = tauri::Url::from_file_path(path).map_err(|()| Error::empty())?;
        Uri::CreateUri(&HSTRING::from(url.as_str()))
    }

    /// マニフェストの Identity の Version。
    fn identity_version(manifest: &str) -> Option<(u16, u16, u16, u16)> {
        let identity = &manifest[manifest.find("<Identity ")?..];
        let value = identity.split_once(" Version=\"")?.1.split_once('"')?.0;
        let mut parts = value.split('.').map(|part| part.parse().ok());
        Some((
            parts.next()??,
            parts.next()??,
            parts.next()??,
            parts.next()??,
        ))
    }

    #[cfg(test)]
    mod tests {
        use super::identity_version;

        #[test]
        fn マニフェストの版を読む() {
            let manifest = include_str!("../../windows-widgets/package/AppxManifest.xml")
                .replace("__VERSION__", "0.4.5.0");
            assert_eq!(identity_version(&manifest), Some((0, 4, 5, 0)));
        }
    }
}
