//! カードに出す小さな画像 (予定の色の棒、未読の丸) を PNG の data: URL で作る。
use base64::{engine::general_purpose::STANDARD, Engine};

fn crc(bytes: &[u8]) -> u32 {
    !bytes.iter().fold(!0u32, |mut crc, &byte| {
        crc ^= u32::from(byte);
        for _ in 0..8 {
            crc = (crc >> 1) ^ (0xEDB8_8320 & (crc & 1).wrapping_neg());
        }
        crc
    })
}

fn chunk(out: &mut Vec<u8>, kind: &[u8; 4], data: &[u8]) {
    out.extend((data.len() as u32).to_be_bytes());
    let start = out.len();
    out.extend(kind);
    out.extend(data);
    let sum = crc(&out[start..]);
    out.extend(sum.to_be_bytes());
}

/// pixel(x, y) は不透明度 (0〜255)。小さいので圧縮はしない。
fn encode(width: u32, height: u32, [r, g, b]: [u8; 3], pixel: impl Fn(u32, u32) -> u8) -> String {
    let mut raw = Vec::new();
    for y in 0..height {
        raw.push(0);
        for x in 0..width {
            raw.extend([r, g, b, pixel(x, y)]);
        }
    }
    let (mut low, mut high) = (1u32, 0u32);
    for &byte in &raw {
        low = (low + u32::from(byte)) % 65521;
        high = (high + low) % 65521;
    }
    let length = raw.len() as u16;
    let mut data = vec![0x78, 0x01, 0x01];
    data.extend(length.to_le_bytes());
    data.extend((!length).to_le_bytes());
    data.extend(raw);
    data.extend(((high << 16) | low).to_be_bytes());

    let mut out = b"\x89PNG\r\n\x1a\n".to_vec();
    let mut header = Vec::new();
    header.extend(width.to_be_bytes());
    header.extend(height.to_be_bytes());
    header.extend([8, 6, 0, 0, 0]);
    chunk(&mut out, b"IHDR", &header);
    chunk(&mut out, b"IDAT", &data);
    chunk(&mut out, b"IEND", &[]);
    format!("data:image/png;base64,{}", STANDARD.encode(out))
}

/// 角の丸い縦の棒 (4 × 36 を 2 倍で)。
pub fn bar(color: [u8; 3]) -> String {
    encode(8, 72, color, |x, y| {
        let edge = y.min(71 - y) as f32 + 0.5;
        let dx = x as f32 + 0.5 - 4.0;
        let dy = (4.0 - edge).max(0.0);
        coverage(4.0 - (dx * dx + dy * dy).sqrt())
    })
}

/// 丸 (8 × 8 を 2 倍で)。
pub fn dot(color: [u8; 3]) -> String {
    encode(16, 16, color, |x, y| {
        let (dx, dy) = (x as f32 - 7.5, y as f32 - 7.5);
        coverage(7.5 - (dx * dx + dy * dy).sqrt())
    })
}

fn coverage(distance: f32) -> u8 {
    ((distance + 0.5).clamp(0.0, 1.0) * 255.0) as u8
}
