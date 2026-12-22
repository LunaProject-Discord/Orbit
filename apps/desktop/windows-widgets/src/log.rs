//! 記録。画面が無いので、動いたかはここで見る。件名や予定の名前、ログインの情報は書かない。
use std::io::Write;

/// 大きくなったら、古い記録を捨てて書き直す。
const MAX_BYTES: u64 = 256 * 1024;

pub fn log(text: &str) {
    let dir = crate::config::own_dir();
    let _ = std::fs::create_dir_all(&dir);
    let path = dir.join("provider.log");
    let full = std::fs::metadata(&path).is_ok_and(|file| file.len() > MAX_BYTES);
    let file = std::fs::OpenOptions::new()
        .create(true)
        .write(true)
        .append(!full)
        .truncate(full)
        .open(path);
    if let Ok(mut file) = file {
        let now = chrono::Local::now().format("%m/%d %H:%M:%S");
        let _ = writeln!(file, "{now} [{}] {text}", std::process::id());
    }
}
