//! COM のサーバーと `IWidgetProvider` の実装。
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::path::PathBuf;
use std::sync::OnceLock;

use windows::core::{implement, IUnknown, Interface, Ref, Result, BOOL, GUID, HSTRING};
use windows::Win32::Foundation::{CLASS_E_NOAGGREGATION, E_POINTER, HANDLE};
use windows::Win32::System::Com::{
    CoAddRefServerProcess, CoRegisterClassObject, CoReleaseServerProcess, CoRevokeClassObject,
    IClassFactory, IClassFactory_Impl, CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE,
};
use windows::Win32::System::SystemInformation::GetLocalTime;
use windows::Win32::System::Threading::{CreateEventW, SetEvent, WaitForSingleObject, INFINITE};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

use crate::bindings::Microsoft::Windows::Widgets::Providers::{
    IWidgetProvider, IWidgetProvider_Impl, WidgetActionInvokedArgs, WidgetContext,
    WidgetContextChangedArgs, WidgetManager, WidgetUpdateRequestOptions,
};
use crate::cards::{self, Size};

/// package/AppxManifest.xml の ClassId と同じ値。
pub const CLSID_PROVIDER: GUID = GUID::from_u128(0x4bc75d92f2ad4102b8a2269eb9518000);

/// 使われなくなったら終わるための合図 (HANDLE を数で持つ)。
static SHUTDOWN: OnceLock<usize> = OnceLock::new();

fn data_dir() -> PathBuf {
    PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
        .join("Orbit Widgets Prototype")
}

/// ウィジェット ボードからの呼び出しを記録する (画面が無いので、動いたかはここで見る)。
pub fn log(text: &str) {
    let dir = data_dir();
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(mut file) = std::fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(dir.join("provider.log"))
    {
        let _ = writeln!(file, "{} [{}] {text}", clock(), std::process::id());
    }
}

fn clock() -> String {
    let now = unsafe { GetLocalTime() };
    format!("{}:{:02}:{:02}", now.wHour, now.wMinute, now.wSecond)
}

#[implement(IWidgetProvider)]
struct Provider;

impl Provider {
    fn new() -> Self {
        unsafe { CoAddRefServerProcess() };
        Self
    }
}

impl Drop for Provider {
    fn drop(&mut self) {
        if unsafe { CoReleaseServerProcess() } == 0 {
            if let Some(event) = SHUTDOWN.get() {
                let _ = unsafe { SetEvent(HANDLE(*event as *mut _)) };
            }
        }
    }
}

fn update(context: &WidgetContext) -> Result<()> {
    let id = context.Id()?;
    let kind = context.DefinitionId()?.to_string();
    let size = Size::from_index(context.Size()?.0);
    let options = WidgetUpdateRequestOptions::CreateInstance(&id)?;
    options.SetTemplate(&HSTRING::from(cards::template(&kind, size)))?;
    options.SetData(&HSTRING::from(cards::sample_data(&kind, size, &clock())))?;
    WidgetManager::GetDefault()?.UpdateWidget(&options)
}

/// 呼び出しと、更新できたかを記録する。更新の失敗はウィジェット ボードへ返さない (次の機会に描き直す)。
fn handle(call: &str, context: Result<WidgetContext>) {
    let result = context.and_then(|context| {
        let what = format!(
            "{} {} size={}",
            context.DefinitionId()?,
            context.Id()?,
            context.Size()?.0
        );
        update(&context).map(|()| what)
    });
    match result {
        Ok(what) => log(&format!("{call}: {what} 更新した")),
        Err(error) => log(&format!("{call}: 更新できない {error:?}")),
    }
}

impl IWidgetProvider_Impl for Provider_Impl {
    fn CreateWidget(&self, context: Ref<WidgetContext>) -> Result<()> {
        handle("CreateWidget", context.ok().cloned());
        Ok(())
    }

    fn DeleteWidget(&self, id: &HSTRING, _state: &HSTRING) -> Result<()> {
        log(&format!("DeleteWidget: {id}"));
        Ok(())
    }

    fn OnActionInvoked(&self, args: Ref<WidgetActionInvokedArgs>) -> Result<()> {
        let args = args.ok()?;
        let verb = args.Verb()?.to_string();
        log(&format!("OnActionInvoked: {verb} {}", args.Data()?));
        open_orbit(if verb.starts_with("calendar") {
            "calendar"
        } else {
            "mail"
        });
        Ok(())
    }

    fn OnWidgetContextChanged(&self, args: Ref<WidgetContextChangedArgs>) -> Result<()> {
        handle(
            "OnWidgetContextChanged",
            args.ok().and_then(|args| args.WidgetContext()),
        );
        Ok(())
    }

    fn Activate(&self, context: Ref<WidgetContext>) -> Result<()> {
        handle("Activate", context.ok().cloned());
        Ok(())
    }

    fn Deactivate(&self, id: &HSTRING) -> Result<()> {
        log(&format!("Deactivate: {id}"));
        Ok(())
    }
}

/// 入っている Orbit を開く。
fn open_orbit(app: &str) {
    let exe = PathBuf::from(std::env::var_os("LOCALAPPDATA").unwrap_or_default())
        .join("Orbit")
        .join("orbit-desktop.exe");
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    let result = std::process::Command::new(&exe)
        .arg(format!("--app={app}"))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
    if let Err(error) = result {
        log(&format!("Orbit を開けない: {} {error}", exe.display()));
    }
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
        let provider: IWidgetProvider = Provider::new().into();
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
        crate::marshal::register()?;
        let event = CreateEventW(None, true, false, None)?;
        let _ = SHUTDOWN.set(event.0 as usize);
        let factory: IClassFactory = Factory.into();
        let cookie = CoRegisterClassObject(
            &CLSID_PROVIDER,
            &factory,
            CLSCTX_LOCAL_SERVER,
            REGCLS_MULTIPLEUSE,
        )?;
        log(&format!(
            "起動: {:?}",
            std::env::args().skip(1).collect::<Vec<_>>()
        ));
        match WidgetManager::GetDefault().and_then(|manager| manager.GetWidgetInfos()) {
            Ok(widgets) => log(&format!("置いてあるウィジェット: {} 個", widgets.len())),
            Err(error) => log(&format!("置いてあるウィジェットを読めない: {error:?}")),
        }
        WaitForSingleObject(event, INFINITE);
        CoRevokeClassObject(cookie)?;
        log("終了");
    }
    Ok(())
}
