//! `IWidgetProvider` をプロセスをまたいで呼べるようにする登録。
//! Windows は、型の情報 (横に置いた Microsoft.Windows.Widgets.winmd) から橋渡し (proxy / stub) を作れる。
//! その仕組みを使うことを、自分のプロセスに登録する (ウィジェット ボードの側は自分で登録している)。
use windows::core::{Interface, Result, GUID};
use windows::Win32::System::Com::CoRegisterPSClsid;

use crate::bindings::Microsoft::Windows::Widgets::Providers::IWidgetProvider;

/// OS にある、型の情報から橋渡しを作る部品 (Widgets Platform Runtime のマニフェストと同じ値)。
const CLSID_METADATA_MARSHALER: GUID = GUID::from_u128(0x00000355_0000_0000_c000_000000000046);

pub fn register() -> Result<()> {
    unsafe { CoRegisterPSClsid(&IWidgetProvider::IID, &CLSID_METADATA_MARSHALER) }
}
