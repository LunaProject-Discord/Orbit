//! `IWidgetProvider` をプロセスをまたいで呼ぶための橋渡し (proxy / stub) の登録。
//! 中身は横に置いた Microsoft.Windows.Widgets.dll にある。外部の場所を使うパッケージでは、
//! マニフェストの proxyStub の登録から DLL を見つけられないので、起動のたびに自分のプロセスへ登録する。
use windows::core::{IUnknown, Interface, Result, GUID, HRESULT};
use windows::Win32::System::Com::Marshal::CoRegisterPSClsid;
use windows::Win32::System::Com::{
    CoRegisterClassObject, CLSCTX_INPROC_SERVER, REGCLS_MULTIPLEUSE,
};
use windows::Win32::System::LibraryLoader::{
    GetProcAddress, LoadLibraryExW, LOAD_LIBRARY_SEARCH_APPLICATION_DIR,
    LOAD_LIBRARY_SEARCH_SYSTEM32,
};

use crate::bindings::Microsoft::Windows::Widgets::Providers::IWidgetProvider;

const CLSID_PROXY: GUID = GUID::from_u128(0x93022121_b6c9_4a22_90db_763e24fd99e1);

type GetClassObject =
    unsafe extern "system" fn(*const GUID, *const GUID, *mut *mut core::ffi::c_void) -> HRESULT;

pub fn register() -> Result<()> {
    unsafe {
        let library = LoadLibraryExW(
            windows::core::w!("Microsoft.Windows.Widgets.dll"),
            None,
            LOAD_LIBRARY_SEARCH_APPLICATION_DIR | LOAD_LIBRARY_SEARCH_SYSTEM32,
        )?;
        let get = GetProcAddress(library, windows::core::s!("DllGetClassObject"))
            .ok_or_else(windows::core::Error::from_thread)?;
        let get: GetClassObject = core::mem::transmute(get);
        let mut factory = core::ptr::null_mut();
        get(&CLSID_PROXY, &IUnknown::IID, &mut factory).ok()?;
        let factory = IUnknown::from_raw(factory);
        // 登録は、プロセスが終わるまで残す。
        CoRegisterClassObject(
            &CLSID_PROXY,
            &factory,
            CLSCTX_INPROC_SERVER,
            REGCLS_MULTIPLEUSE,
        )?;
        CoRegisterPSClsid(&IWidgetProvider::IID, &CLSID_PROXY)
    }
}
