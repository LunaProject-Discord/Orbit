//! ウィジェット ボードへ「メール」と「予定」を配る、小さなプログラム。
//! ウィジェット ボードが COM (CLSID) で起動し、`IWidgetProvider` を呼ぶ。
#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
#[allow(warnings)]
mod bindings;
mod cards;
#[cfg(windows)]
mod marshal;
#[cfg(windows)]
mod provider;

#[cfg(windows)]
fn main() {
    if let Err(error) = provider::serve() {
        provider::log(&format!("終了: {error:?}"));
        std::process::exit(1);
    }
}

#[cfg(not(windows))]
fn main() {
    // Windows 以外では、カードの中身だけを確かめられる (cargo test)。
    println!("{}", cards::template("mail", cards::Size::Medium));
}
