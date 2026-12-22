//! COM のサーバーと `IWidgetProvider` の実装。
use std::os::windows::process::CommandExt;
use std::sync::OnceLock;

use windows::core::{implement, IUnknown, Interface, Ref, Result, BOOL, GUID, HSTRING};
use windows::Win32::Foundation::{CLASS_E_NOAGGREGATION, E_POINTER, HANDLE};
use windows::Win32::System::Com::{
    CoAddRefServerProcess, CoRegisterClassObject, CoReleaseServerProcess, CoRevokeClassObject,
    IClassFactory, IClassFactory_Impl, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE,
};
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

use crate::bindings::Microsoft::Windows::Widgets::Providers::{
    IWidgetProvider, IWidgetProvider_Impl, WidgetActionInvokedArgs, WidgetContext,
    WidgetContextChangedArgs,
};
use crate::board;
use crate::log::log;

/// package/AppxManifest.xml の ClassId と同じ値。
pub const CLSID_PROVIDER: GUID = GUID::from_u128(0x4bc75d92f2ad4102b8a2269eb9518000);

/// 使われなくなったら終わるための合図 (HANDLE を数で持つ)。
static SHUTDOWN: OnceLock<usize> = OnceLock::new();

/// 持っている間は、このプログラムを終わらせない。
pub struct KeepAlive;

impl KeepAlive {
    pub fn new() -> Self {
        unsafe { CoAddRefServerProcess() };
        Self
    }
}

impl Drop for KeepAlive {
    fn drop(&mut self) {
        if unsafe { CoReleaseServerProcess() } == 0 {
            if let Some(event) = SHUTDOWN.get() {
                let _ = unsafe { SetEvent(HANDLE(*event as *mut _)) };
            }
        }
    }
}

#[implement(IWidgetProvider)]
struct Provider(#[allow(dead_code)] KeepAlive);

/// 失敗は記録だけして、ウィジェット ボードへは返さない (次の機会に描き直す)。
fn handle(call: &str, result: Result<()>) -> Result<()> {
    if let Err(error) = result {
        log(&format!("{call}: {error:?}"));
    }
    Ok(())
}

impl IWidgetProvider_Impl for Provider_Impl {
    fn CreateWidget(&self, context: Ref<WidgetContext>) -> Result<()> {
        handle("CreateWidget", context.ok().and_then(board::place))
    }

    fn DeleteWidget(&self, id: &HSTRING, _state: &HSTRING) -> Result<()> {
        board::remove(id);
        Ok(())
    }

    fn OnActionInvoked(&self, args: Ref<WidgetActionInvokedArgs>) -> Result<()> {
        handle("OnActionInvoked", args.ok().and_then(open))
    }

    fn OnWidgetContextChanged(&self, args: Ref<WidgetContextChangedArgs>) -> Result<()> {
        let context = args.ok().and_then(|args| args.WidgetContext());
        handle(
            "OnWidgetContextChanged",
            context.and_then(|context| board::place(&context)),
        )
    }

    fn Activate(&self, context: Ref<WidgetContext>) -> Result<()> {
        handle("Activate", context.ok().and_then(board::activate))
    }

    fn Deactivate(&self, id: &HSTRING) -> Result<()> {
        board::deactivate(id);
        Ok(())
    }
}

/// 押された所を、Orbit で開く (src-tauri/src/launch.rs の open_target)。
fn open(args: &WidgetActionInvokedArgs) -> Result<()> {
    if args.Verb()? != "open" {
        return Ok(());
    }
    let data: serde_json::Value =
        serde_json::from_str(&args.Data()?.to_string()).unwrap_or_default();
    let target = data["target"].as_str().unwrap_or(crate::cards::OPEN_MAIL);
    // 入っている場所は <Orbit>\widgets\orbit-widgets.exe。
    let Some(exe) = std::env::current_exe()
        .ok()
        .and_then(|path| Some(path.parent()?.parent()?.join("orbit-desktop.exe")))
    else {
        return Ok(());
    };
    // 引数は 1 つにまとめて渡るので、空白や引用符が混ざっても別の引数にはならない。
    let result = std::process::Command::new(&exe)
        .arg(format!("--open={target}"))
        // このプログラムと一緒に終わらされないように、切り離して起動する。
        .creation_flags(windows::Win32::System::Threading::DETACHED_PROCESS.0)
        .spawn();
    if let Err(error) = result {
        log(&format!("Orbit を開けない: {} {error}", exe.display()));
    }
    Ok(())
}

#[implement(IClassFactory)]
struct Factory;

impl IClassFactory_Impl for Factory_Impl {
    fn CreateInstance(
        &self,
        outer: Ref<IUnknown>,
        iid: *const GUID,
        object: *mut *mut core::ffi::c_void,
    ) -> Result<()> {
        if object.is_null() || iid.is_null() {
            return Err(E_POINTER.into());
        }
        unsafe { *object = core::ptr::null_mut() };
        if outer.is_some() {
            return Err(CLASS_E_NOAGGREGATION.into());
        }
        let provider: IWidgetProvider = Provider(KeepAlive::new()).into();
        // Orbit の本体は、ログインやカレンダーの表示が変わると、ここだけを呼んで描き直しを頼む
        // (src-tauri/src/widgets.rs の refresh)。ウィジェット ボードからも、起動のたびに 1 度呼ばれる。
        board::reload();
        unsafe { provider.query(iid, object).ok() }
    }

    fn LockServer(&self, _lock: BOOL) -> Result<()> {
        Ok(())
    }
}

/// 登録して、使われなくなるまで待つ。
pub fn serve() -> Result<()> {
    unsafe {
        RoInitialize(RO_INIT_MULTITHREADED)?;
        let event = CreateEventW(None, true, false, None)?;
        let _ = SHUTDOWN.set(event.0 as usize);
        let factory: IClassFactory = Factory.into();
        let cookie = CoRegisterClassObject(
            &CLSID_PROVIDER,
            &factory,
            CLSCTX_LOCAL_SERVER,
            REGCLS_MULTIPLEUSE,
        )?;
        log("起動");
        WaitForSingleObject(event, INFINITE);
        CoRevokeClassObject(cookie)?;
        log("終了");
    }
    Ok(())
}
