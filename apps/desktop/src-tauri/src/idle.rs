//! パソコンで最後に操作 (キーボード・マウスなど) してからの秒数。
//! デスクトップ版を使っている間はスマホへ通知を送らないために、画面がサーバーへ知らせる
//! (apps/web の lib/desktop/presence.ts)。Orbit のウィンドウの外での操作も数える。
//! Linux では取れない (X11 / Wayland で方法が違う) ので None を返し、画面が自分の操作から決める。

/// 最後の操作からの秒数。取れなければ None。
#[tauri::command]
pub fn system_idle_seconds() -> Option<f64> {
    imp::idle_seconds()
}

#[cfg(windows)]
mod imp {
    use windows::Win32::System::SystemInformation::GetTickCount;
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};

    pub fn idle_seconds() -> Option<f64> {
        let mut info = LASTINPUTINFO {
            cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32,
            dwTime: 0,
        };
        // SAFETY: 大きさを入れた LASTINPUTINFO を渡すだけ。
        let ok = unsafe { GetLastInputInfo(&mut info) }.as_bool();
        if !ok {
            return None;
        }
        // どちらも起動からのミリ秒 (32 ビットで約 49 日ごとに一周する) なので、差は wrapping で取る。
        // SAFETY: 引数の無い呼び出し。
        let now = unsafe { GetTickCount() };
        Some(f64::from(now.wrapping_sub(info.dwTime)) / 1000.0)
    }
}

#[cfg(target_os = "macos")]
mod imp {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceSecondsSinceLastEventType(state_id: i32, event_type: u32) -> f64;
    }

    /// kCGEventSourceStateCombinedSessionState
    const COMBINED_SESSION_STATE: i32 = 0;
    /// kCGAnyInputEventType
    const ANY_INPUT_EVENT_TYPE: u32 = !0;

    pub fn idle_seconds() -> Option<f64> {
        // SAFETY: 引数は定数だけで、戻り値は秒数。
        let seconds = unsafe {
            CGEventSourceSecondsSinceLastEventType(COMBINED_SESSION_STATE, ANY_INPUT_EVENT_TYPE)
        };
        (seconds.is_finite() && seconds >= 0.0).then_some(seconds)
    }
}

#[cfg(not(any(windows, target_os = "macos")))]
mod imp {
    pub fn idle_seconds() -> Option<f64> {
        None
    }
}
