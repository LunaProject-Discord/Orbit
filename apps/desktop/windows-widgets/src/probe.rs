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
    use windows::core::{implement, w, Interface, Result, GUID, HSTRING, PWSTR};
    use windows::ApplicationModel::AppExtensions::AppExtensionCatalog;
    use windows::Win32::Security::Credentials::{
        CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_LOCAL_SERVER};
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
            // ウィジェットごとに違う ID にする。
            Ok(format!("probe-{}", self.0).into())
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

    /// 結果は引数のファイルへ書く (パッケージの ID で動かすと、標準出力を受け取れない)。
    fn write(text: &str) {
        use std::io::Write;
        println!("{text}");
        if let Some(path) = std::env::args().nth(1) {
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(path)
            {
                let _ = writeln!(file, "{text}");
            }
        }
    }

    macro_rules! out {
        ($($arg:tt)*) => { write(&format!($($arg)*)) };
    }

    fn report<T>(what: &str, result: Result<T>) -> Option<T> {
        match result {
            Ok(value) => {
                out!("OK: {what}");
                Some(value)
            }
            Err(error) => {
                out!("NG: {what}: {error:?}");
                None
            }
        }
    }

    /// Orbit の本体 (src-tauri/src/widgets.rs) の代わりに、接続先とログインを渡す。
    fn login(server_url: &str, token: &str) -> Result<()> {
        let mut value =
            format!("{{\"serverUrl\":\"{server_url}\",\"sessionToken\":\"{token}\"}}").into_bytes();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(w!("jp.lunaproject.orbit/widgets").0.cast_mut()),
            CredentialBlobSize: value.len() as u32,
            CredentialBlob: value.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }
    }

    pub fn run() {
        // <結果のファイル> login <接続先> <トークン>
        let args: Vec<String> = std::env::args().skip(2).collect();
        if let [command, server_url, token] = args.as_slice() {
            if command == "login" {
                report("ログインを渡す", login(server_url, token));
                write("END");
                return;
            }
        }
        unsafe { RoInitialize(RO_INIT_MULTITHREADED).unwrap() };
        report("ウィジェットの配り手の一覧を読む", list());
        let provider: Option<IWidgetProvider> =
            report("COM で配り手を起動する (IWidgetProvider)", unsafe {
                CoCreateInstance(&CLSID_PROVIDER, None, CLSCTX_LOCAL_SERVER)
            });
        let Some(provider) = provider else {
            write("END");
            return;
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
        // ウィジェット ボードを開いている間と同じように、取得と更新が終わるまで持っておく。
        std::thread::sleep(std::time::Duration::from_secs(6));
        write("END");
    }

    fn list() -> Result<()> {
        let catalog = AppExtensionCatalog::Open(&"com.microsoft.windows.widgets".into())?;
        for extension in catalog.FindAllAsync()?.join()? {
            out!(
                "  {} / {} / {}",
                extension.Package()?.Id()?.FamilyName()?,
                extension.Id()?,
                extension.DisplayName()?
            );
        }
        Ok(())
    }
}
