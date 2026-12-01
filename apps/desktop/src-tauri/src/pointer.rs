//! マウスの設定を画面側へ伝える。
//!
//! 画面側には、1 回のクリックと 2 回のクリックで動きを分けている所がある (Calendar のサイドバーの
//! アカウント名)。1 回目のあと 2 回目を待つ時間を、OS の「ダブルクリックの間隔」に合わせる。

/// macOS の設定の値 (秒) を ms に直す。読めない値や 0 以下は None。
#[cfg_attr(not(any(target_os = "macos", test)), allow(dead_code))]
fn seconds_to_ms(value: &str) -> Option<u32> {
    let seconds: f64 = value.trim().parse().ok()?;
    if !seconds.is_finite() || seconds <= 0.0 {
        return None;
    }
    Some((seconds * 1000.0).round() as u32)
}

#[cfg(windows)]
fn interval() -> Option<u32> {
    // コントロールパネルの「ダブルクリックの速度」(既定は 500ms)。
    let ms = unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetDoubleClickTime() };
    (ms > 0).then_some(ms)
}

#[cfg(target_os = "macos")]
fn interval() -> Option<u32> {
    // システム設定の「ダブルクリックの間隔」。変えたことが無ければ値が無く、OS の既定は 0.5 秒。
    let output = std::process::Command::new("/usr/bin/defaults")
        .args(["read", "-g", "com.apple.mouse.doubleClickThreshold"])
        .output()
        .ok()?;
    if !output.status.success() {
        return Some(500);
    }
    seconds_to_ms(&String::from_utf8_lossy(&output.stdout))
}

#[cfg(not(any(windows, target_os = "macos")))]
fn interval() -> Option<u32> {
    // Linux は環境ごとに設定の場所が違うので、画面側の既定の値に任せる。
    None
}

/// OS のダブルクリックの間隔 (ms)。分からなければ None (画面側の既定の値を使う)。
/// 設定は利用者がいつでも変えられるので、呼ばれるたびに読む。
#[tauri::command]
pub async fn double_click_interval() -> Option<u32> {
    interval()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn 秒の値を_ms_に直す() {
        assert_eq!(seconds_to_ms("0.5\n"), Some(500));
        assert_eq!(seconds_to_ms("1.1"), Some(1100));
        assert_eq!(seconds_to_ms("0"), None);
        assert_eq!(seconds_to_ms("abc"), None);
    }
}
