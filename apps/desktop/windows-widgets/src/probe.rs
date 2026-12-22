//! ウィジェット ボードの代わりに、登録した内容と呼び出しを確かめる道具 (scripts/check.ps1 から使う)。
#[cfg(windows)]
#[allow(warnings)]
mod bindings;

#[cfg(windows)]
fn main() {
    probe::run();
}

#[cfg(not(windows))]
fn main() {}

#[cfg(windows)]
mod probe {
    use windows::core::{implement, IUnknown, Interface, Result, GUID, HRESULT, HSTRING};
    use windows::ApplicationModel::AppExtensions::AppExtensionCatalog;
    use windows::Win32::System::Com::{
        CoCreateInstance, CoRegisterClassObject, CoRegisterPSClsid, CLSCTX_INPROC_SERVER,
        CLSCTX_LOCAL_SERVER, REGCLS_MULTIPLEUSE,
    };
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};

    use crate::bindings::Microsoft::Windows::Widgets::Providers::{
        IWidgetContext, IWidgetContext_Impl, IWidgetProvider, WidgetContext,
    };
    use crate::bindings::Microsoft::Windows::Widgets::WidgetSize;

    const CLSID_PROVIDER: GUID = GUID::from_u128(0x4bc75d92f2ad4102b8a2269eb9518000);

    #[implement(IWidgetContext)]
    struct Context(&'static str, i32);

    impl IWidgetContext_Impl for Context_Impl {
        fn Id(&self) -> Result<HSTRING> {
            Ok("probe-widget".into())
        }
        fn DefinitionId(&self) -> Result<HSTRING> {
            Ok(self.0.into())
        }
        fn Size(&self) -> Result<WidgetSize> {
            Ok(WidgetSize(self.1))
        }
        fn IsActive(&self) -> Result<bool> {
            Ok(true)
        }
    }

    fn report<T>(what: &str, result: Result<T>) -> Option<T> {
        match result {
            Ok(value) => {
                println!("OK: {what}");
                Some(value)
            }
            Err(error) => {
                println!("NG: {what}: {error:?}");
                None
            }
        }
    }

    pub fn run() {
        unsafe { RoInitialize(RO_INIT_MULTITHREADED).unwrap() };
        report("ウィジェットの配り手の一覧を読む", list());
        report("IWidgetProvider の橋渡しを登録する", register_proxy());
        let provider: Option<IWidgetProvider> =
            report("COM で配り手を起動する (IWidgetProvider)", unsafe {
                CoCreateInstance(&CLSID_PROVIDER, None, CLSCTX_LOCAL_SERVER)
            });
        let Some(provider) = provider else {
            std::process::exit(1);
        };
        report(
            "DeleteWidget を呼ぶ",
            provider.DeleteWidget(&"probe-widget".into(), &HSTRING::new()),
        );
        for (kind, size) in [("Orbit_Mail", 1), ("Orbit_Agenda", 2)] {
            let context: IWidgetContext = Context(kind, size).into();
            // WidgetContext の既定のインターフェイスは IWidgetContext なので、同じポインターとして渡せる。
            let context: WidgetContext = unsafe { WidgetContext::from_raw(context.into_raw()) };
            report(
                &format!("CreateWidget を呼ぶ ({kind})"),
                provider.CreateWidget(&context),
            );
        }
    }

    /// ウィジェット ボードは自分で持っている、IWidgetProvider のプロセス間の橋渡し (proxy / stub) を登録する。
    fn register_proxy() -> Result<()> {
        const CLSID_PROXY: GUID = GUID::from_u128(0x93022121_b6c9_4a22_90db_763e24fd99e1);
        type GetClassObject = unsafe extern "system" fn(
            *const GUID,
            *const GUID,
            *mut *mut core::ffi::c_void,
        ) -> HRESULT;
        unsafe {
            let library = LoadLibraryW(windows::core::w!("Microsoft.Windows.Widgets.dll"))?;
            let get = GetProcAddress(library, windows::core::s!("DllGetClassObject"))
                .ok_or_else(windows::core::Error::from_thread)?;
            let get: GetClassObject = core::mem::transmute(get);
            let mut factory = core::ptr::null_mut();
            get(&CLSID_PROXY, &IUnknown::IID, &mut factory).ok()?;
            let factory = IUnknown::from_raw(factory);
            CoRegisterClassObject(
                &CLSID_PROXY,
                &factory,
                CLSCTX_INPROC_SERVER,
                REGCLS_MULTIPLEUSE,
            )?;
            for iid in [IWidgetProvider::IID, IWidgetContext::IID] {
                CoRegisterPSClsid(&iid, &CLSID_PROXY)?;
            }
        }
        Ok(())
    }

    fn list() -> Result<()> {
        let catalog = AppExtensionCatalog::Open(&"com.microsoft.windows.widgets".into())?;
        for extension in catalog.FindAllAsync()?.join()? {
            println!(
                "  {} / {} / {}",
                extension.Package()?.Id()?.FamilyName()?,
                extension.Id()?,
                extension.DisplayName()?
            );
        }
        Ok(())
    }
}
