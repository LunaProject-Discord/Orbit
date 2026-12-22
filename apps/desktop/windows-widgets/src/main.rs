//! ウィジェット ボードへ「メール」と「予定」を配る、小さなプログラム。
//! ウィジェット ボードが COM (CLSID) で起動し、`IWidgetProvider` を呼ぶ。
#![cfg_attr(windows, windows_subsystem = "windows")]

mod agenda;
#[cfg(windows)]
mod api;
#[cfg(windows)]
#[allow(warnings)]
mod bindings;
#[cfg(windows)]
mod board;
mod cards;
#[cfg(windows)]
mod config;
mod dates;
#[cfg(windows)]
mod log;
mod png;
#[cfg(windows)]
mod provider;

#[cfg(windows)]
fn main() {
    if let Err(error) = provider::serve() {
        log::log(&format!("終了: {error:?}"));
        std::process::exit(1);
    }
}

/// Windows 以外では動かない (日付・予定・カードの処理だけを cargo test で確かめられる)。
#[cfg(not(windows))]
fn main() {}
