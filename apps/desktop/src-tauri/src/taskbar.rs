//! Windows のタスクバーで、アプリ (メール・カレンダー) ごとにウィンドウを分ける。
//!
//! タスクバーは、ウィンドウを AppUserModelID ごとに 1 つのボタンにまとめ、その ID のショートカットの
//! アイコンを出す。Orbit は 1 つの実行ファイルなので、何もしないと全ウィンドウが同じボタンにまとまる。
//! そこでウィンドウごとに、そのアプリの ID と、ピン留めしたときの起動方法・名前・アイコンを付ける。
//! ID はインストーラーが作るショートカット (windows/orbit.nsh の ORBIT_LNK_APP_ID) と合わせる。
//! macOS の Dock と Linux のドックは、アプリ (プロセス) ごとにまとめるので分けられない。

use tauri::{AppHandle, Runtime, WebviewWindow};

use crate::launch::OrbitApp;

/// そのアプリのウィンドウに付ける AppUserModelID。メールはアプリの識別子のまま (通知もこの ID で出す)。
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) fn app_user_model_id(identifier: &str, product: OrbitApp) -> String {
    match product {
        OrbitApp::Mail => identifier.to_owned(),
        OrbitApp::Calendar => format!("{identifier}.calendar"),
        OrbitApp::Contacts => format!("{identifier}.contacts"),
    }
}

/// タスクバーでの名前 (ショートカットの名前と同じ)。
#[cfg_attr(not(windows), allow(dead_code))]
fn display_name(product: OrbitApp) -> &'static str {
    match product {
        OrbitApp::Mail => "Orbit Mail",
        OrbitApp::Calendar => "Orbit Calendar",
        OrbitApp::Contacts => "Orbit Contacts",
    }
}

/// 起動の引数 (--app=) とアイコンのファイル名に使う名前。
#[cfg_attr(not(windows), allow(dead_code))]
fn app_name(product: OrbitApp) -> &'static str {
    match product {
        OrbitApp::Mail => "mail",
        OrbitApp::Calendar => "calendar",
        OrbitApp::Contacts => "contacts",
    }
}

/// ウィンドウに、そのアプリの AppUserModelID などを付ける。開発中 (target\debug など) は何もしない
/// (登録されていない ID になり、通知の出方が変わるため。src/toast.rs の app_id と同じ判断)。
#[cfg(windows)]
pub(crate) fn assign<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>, product: OrbitApp) {
    let Ok(exe) = tauri::utils::platform::current_exe() else {
        return;
    };
    let Some(dir) = exe.parent() else {
        return;
    };
    let dir_text = dir.display().to_string();
    if dir_text.ends_with("\\target\\debug") || dir_text.ends_with("\\target\\release") {
        return;
    }
    let Ok(hwnd) = window.hwnd() else {
        return;
    };
    // HWND はスレッドをまたいで渡せないので、数値にして渡す。
    let raw = hwnd.0 as isize;
    let id = app_user_model_id(&app.config().identifier, product);
    let command = format!("\"{}\" --app={}", exe.display(), app_name(product));
    let icon = format!(
        "{}\\icons\\orbit-{}.ico,0",
        dir.display(),
        app_name(product)
    );
    let name = display_name(product).to_owned();
    let _ = window.run_on_main_thread(move || {
        if let Err(error) = set_properties(raw, &id, &command, &icon, &name) {
            eprintln!("タスクバーの ID を付けられませんでした: {error}");
        }
    });
}

#[cfg(not(windows))]
pub(crate) fn assign<R: Runtime>(
    _app: &AppHandle<R>,
    _window: &WebviewWindow<R>,
    _product: OrbitApp,
) {
}

#[cfg(windows)]
fn set_properties(
    raw: isize,
    id: &str,
    command: &str,
    icon: &str,
    name: &str,
) -> windows::core::Result<()> {
    use windows::Win32::Foundation::{HWND, PROPERTYKEY};
    use windows::Win32::Storage::EnhancedStorage::{
        PKEY_AppUserModel_ID, PKEY_AppUserModel_RelaunchCommand,
        PKEY_AppUserModel_RelaunchDisplayNameResource, PKEY_AppUserModel_RelaunchIconResource,
    };
    use windows::Win32::UI::Shell::PropertiesSystem::{
        IPropertyStore, SHGetPropertyStoreForWindow,
    };

    let hwnd = HWND(raw as *mut core::ffi::c_void);
    unsafe {
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd)?;
        let set = |key: &PROPERTYKEY, value: &str| -> windows::core::Result<()> {
            let mut variant = string_variant(value)?;
            let result = store.SetValue(key, &variant);
            let _ = windows::Win32::System::Com::StructuredStorage::PropVariantClear(&mut variant);
            result
        };
        // 起動方法・名前・アイコンは、ID より先に付ける (ID が変わった時点でタスクバーが読み直すため)。
        set(&PKEY_AppUserModel_RelaunchCommand, command)?;
        set(&PKEY_AppUserModel_RelaunchDisplayNameResource, name)?;
        set(&PKEY_AppUserModel_RelaunchIconResource, icon)?;
        set(&PKEY_AppUserModel_ID, id)?;
        store.Commit()
    }
}

/// 文字列 (VT_LPWSTR) の PROPVARIANT。文字列は SHStrDupW で確保し、PropVariantClear で解放する。
#[cfg(windows)]
fn string_variant(
    value: &str,
) -> windows::core::Result<windows::Win32::System::Com::StructuredStorage::PROPVARIANT> {
    use core::mem::ManuallyDrop;
    use windows::core::HSTRING;
    use windows::Win32::System::Com::StructuredStorage::{
        PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
    };
    use windows::Win32::System::Variant::VT_LPWSTR;
    use windows::Win32::UI::Shell::SHStrDupW;

    let text = unsafe { SHStrDupW(&HSTRING::from(value))? };
    Ok(PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_LPWSTR,
                wReserved1: 0,
                wReserved2: 0,
                wReserved3: 0,
                Anonymous: PROPVARIANT_0_0_0 { pwszVal: text },
            }),
        },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mail_keeps_the_identifier_and_others_get_a_suffix() {
        assert_eq!(
            app_user_model_id("jp.lunaproject.orbit", OrbitApp::Mail),
            "jp.lunaproject.orbit"
        );
        assert_eq!(
            app_user_model_id("jp.lunaproject.orbit", OrbitApp::Calendar),
            "jp.lunaproject.orbit.calendar"
        );
    }
}
