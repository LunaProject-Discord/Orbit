import { desktopPlatform, isDesktopApp } from "@/lib/desktop/app";

/**
 * メールのソース (RFC 822 の原文) の表示。どの画面からでも開けるよう、開く依頼は
 * openMessageSource で受け付け、メールの画面に 1 つだけ置いた MessageSourceHost
 * (components/mail/message-source-dialog.tsx) が表示する。
 */

/** ソースを表示するメール。 */
export type MessageSourceTarget = {
  /** messages.id */
  id: string;
  /** 保存するときのファイル名に使う。 */
  subject: string;
};

type Listener = (target: MessageSourceTarget) => void;

const listeners = new Set<Listener>();

/** メールのソースの画面を開く。 */
export function openMessageSource(target: MessageSourceTarget) {
  for (const listener of listeners) listener(target);
}

/** ソースを開く依頼を受け取る。戻り値で受け取りをやめる。 */
export function onMessageSourceRequest(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 画面に出す文字数の上限。大きな添付ファイルを含むメールは何十 MB にもなり、
 * そのまま出すと画面が固まるので、先頭だけを出す (コピーと保存は全体)。
 */
export const SOURCE_DISPLAY_LIMIT = 1_000_000;

/** 原文を文字にした結果。 */
export type DecodedSource = {
  text: string;
  /**
   * UTF-8 以外の文字コード (ISO-2022-JP や Shift_JIS など) の部分を読める文字に直したか。
   * 直したときは、表示とコピーの内容が元のバイト列と同じではない。
   */
  converted: boolean;
};

/** 入れ子の深さの上限。これより深い部分は UTF-8 としてそのまま読む。 */
const MAX_DEPTH = 32;

type DecodeState = { converted: boolean };

/**
 * 原文のバイト列を文字にする。
 *
 * 見出しと base64 / quoted-printable の本文は ASCII なので UTF-8 として読む
 * (8 ビットのまま入った UTF-8 もそのまま読める)。7bit / 8bit のまま入った本文は、
 * その部分の Content-Type の charset で読む。ISO-2022-JP の本文を UTF-8 として
 * 読むと、切り替えの ESC (制御文字) が文字の中に残り、コピーした先で ESC が抜けて
 * 「$B...(B」のように化ける。Shift_JIS などの 8 ビットの本文は置き換え文字 (U+FFFD)
 * になって元に戻せない。元のバイト列そのものは「保存」で取り出せる。
 */
export function decodeSource(bytes: Uint8Array): DecodedSource {
  const state: DecodeState = { converted: false };
  // windows-1252 は 1 バイトを必ず 1 文字にするので、文字の位置がバイトの位置と一致する。
  // 区切りや見出しを探すのに使う (ASCII の部分は元のまま)。
  const latin = new TextDecoder("windows-1252").decode(bytes);
  const text = decodeEntity(bytes, latin, 0, bytes.length, null, 0, state);
  return { text, converted: state.converted };
}

/** 見出しと本文からなる 1 つの部分 (メール全体、multipart の各部分) を文字にする。 */
function decodeEntity(
  bytes: Uint8Array,
  latin: string,
  start: number,
  end: number,
  parentCharset: string | null,
  depth: number,
  state: DecodeState,
): string {
  if (depth > MAX_DEPTH) return decodeUtf8(bytes, start, end);
  const found = findHeaderEnd(latin, start, end);
  if (found === null) {
    // 見出しだけ (本文が無い) の部分。
    return decodeHeader(bytes, start, end, parentCharset, state);
  }
  const headerText = latin.slice(start, found.headerEnd);
  const contentType = parseContentType(headerValue(headerText, "content-type"));
  const encoding = (headerValue(headerText, "content-transfer-encoding") ?? "")
    .trim()
    .toLowerCase();
  const charset = contentType.charset ?? parentCharset;
  const head = decodeHeader(bytes, start, found.bodyStart, charset, state);
  const bodyStart = found.bodyStart;
  const encoded = encoding === "base64" || encoding === "quoted-printable";

  if (contentType.type.startsWith("multipart/") && contentType.boundary) {
    return (
      head +
      decodeMultipart(
        bytes,
        latin,
        bodyStart,
        end,
        contentType.boundary,
        charset,
        depth,
        state,
      )
    );
  }
  if (encoded) return head + decodeUtf8(bytes, bodyStart, end);
  if (
    contentType.type === "message/rfc822" ||
    contentType.type === "message/global"
  ) {
    return (
      head + decodeEntity(bytes, latin, bodyStart, end, null, depth + 1, state)
    );
  }
  return (
    head + decodeWithCharset(bytes, bodyStart, end, contentType.charset, state)
  );
}

/** multipart の本文を区切りごとに分けて、各部分を文字にする。 */
function decodeMultipart(
  bytes: Uint8Array,
  latin: string,
  start: number,
  end: number,
  boundary: string,
  charset: string | null,
  depth: number,
  state: DecodeState,
): string {
  const delimiter = `--${boundary}`;
  // 区切りの行の先頭の位置 (行頭の "--boundary")。
  const marks: number[] = [];
  let from = start;
  while (from < end) {
    const index = latin.indexOf(delimiter, from);
    if (index < 0 || index >= end) break;
    if (index === start || latin[index - 1] === "\n") marks.push(index);
    from = index + delimiter.length;
  }
  if (marks.length === 0) return decodeUtf8(bytes, start, end);

  // 最初の区切りより前 (preamble)。
  let out = decodeUtf8(bytes, start, marks[0]);
  for (let i = 0; i < marks.length; i++) {
    const mark = marks[i];
    const last = i + 1 === marks.length;
    const next = last ? end : marks[i + 1];
    const lineEnd = latin.indexOf("\n", mark);
    const delimiterEnd = lineEnd < 0 || lineEnd >= next ? next : lineEnd + 1;
    out += decodeUtf8(bytes, mark, delimiterEnd);
    if (latin.startsWith(`${delimiter}--`, mark)) {
      // 終わりの区切りの後ろ (epilogue)。
      out += decodeUtf8(bytes, delimiterEnd, next);
      continue;
    }
    // 次の区切りの直前の改行は区切りの一部なので、部分の中身に含めない。
    let partEnd = next;
    if (!last) {
      if (partEnd > delimiterEnd && latin[partEnd - 1] === "\n") partEnd--;
      if (partEnd > delimiterEnd && latin[partEnd - 1] === "\r") partEnd--;
    }
    out += decodeEntity(
      bytes,
      latin,
      delimiterEnd,
      partEnd,
      charset,
      depth + 1,
      state,
    );
    out += decodeUtf8(bytes, partEnd, next);
  }
  return out;
}

/** 見出しの終わり (空行) を探す。見つからなければ null。 */
function findHeaderEnd(
  latin: string,
  start: number,
  end: number,
): { headerEnd: number; bodyStart: number } | null {
  // 部分が空行で始まるときは見出しが無い。
  if (latin.startsWith("\r\n", start) && start + 2 <= end) {
    return { headerEnd: start, bodyStart: start + 2 };
  }
  if (latin[start] === "\n" && start < end) {
    return { headerEnd: start, bodyStart: start + 1 };
  }
  let from = start;
  while (from < end) {
    const index = latin.indexOf("\n", from);
    if (index < 0 || index + 1 >= end) return null;
    if (latin[index + 1] === "\n") {
      return { headerEnd: index + 1, bodyStart: index + 2 };
    }
    if (latin.startsWith("\r\n", index + 1) && index + 3 <= end) {
      return { headerEnd: index + 1, bodyStart: index + 3 };
    }
    from = index + 1;
  }
  return null;
}

/** 見出しの値 (折り返しをつないだもの)。無ければ null。 */
function headerValue(header: string, name: string): string | null {
  const lines = header.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const colon = line.indexOf(":");
    if (colon <= 0) continue;
    if (line.slice(0, colon).trim().toLowerCase() !== name) continue;
    let value = line.slice(colon + 1);
    while (i + 1 < lines.length && /^[ \t]/.test(lines[i + 1])) {
      i++;
      value += ` ${lines[i].trim()}`;
    }
    return value.trim();
  }
  return null;
}

type ContentType = {
  type: string;
  charset: string | null;
  boundary: string | null;
};

/** Content-Type の値から種類と charset、boundary を取り出す。 */
function parseContentType(value: string | null): ContentType {
  if (!value) return { type: "text/plain", charset: null, boundary: null };
  const semicolon = value.indexOf(";");
  const type = (semicolon < 0 ? value : value.slice(0, semicolon))
    .trim()
    .toLowerCase();
  const params = new Map<string, string>();
  if (semicolon >= 0) {
    const pattern =
      /;\s*([A-Za-z0-9!#$%&'*+.^_`|~-]+)\s*=\s*("(?:[^"\\]|\\.)*"|[^;\s]*)/g;
    for (const match of value.slice(semicolon).matchAll(pattern)) {
      let paramValue = match[2];
      if (paramValue.startsWith('"')) {
        paramValue = paramValue.slice(1, -1).replace(/\\(.)/g, "$1");
      }
      params.set(match[1].toLowerCase(), paramValue);
    }
  }
  return {
    type: type || "text/plain",
    charset: params.get("charset")?.trim().toLowerCase() || null,
    boundary: params.get("boundary") || null,
  };
}

/**
 * 見出しを文字にする。見出しは本来 ASCII だが、UTF-8 (RFC 6532) や、まれに本文と同じ
 * 文字コードの 8 ビットのまま入っていることがあるので、UTF-8 として読めなければ
 * charset で読む。
 */
function decodeHeader(
  bytes: Uint8Array,
  start: number,
  end: number,
  charset: string | null,
  state: DecodeState,
): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(start, end),
    );
  } catch {
    return decodeWithCharset(bytes, start, end, charset, state);
  }
}

/** 本文を charset で読む。UTF-8 と ASCII、知らない charset は UTF-8 として読む。 */
function decodeWithCharset(
  bytes: Uint8Array,
  start: number,
  end: number,
  charset: string | null,
  state: DecodeState,
): string {
  const slice = bytes.subarray(start, end);
  const decoder = charsetDecoder(charset);
  // ASCII だけなら、どの charset でも同じ文字になる。
  if (!decoder || isPlainAscii(slice)) return decodeUtf8(bytes, start, end);
  state.converted = true;
  return decoder.decode(slice);
}

/**
 * TextDecoder が知らないがメールで使われる charset の名前を、WHATWG Encoding の
 * 名前に読み替える。us-ascii は TextDecoder では windows-1252 になるので UTF-8 にする
 * (ASCII の範囲なら同じで、8 ビットのまま入った UTF-8 も読める)。
 */
const CHARSET_ALIASES: Record<string, string> = {
  cp932: "shift_jis",
  "x-ms-cp932": "shift_jis",
  "x-euc-jp": "euc-jp",
  "iso-2022-jp-1": "iso-2022-jp",
  "iso-2022-jp-2": "iso-2022-jp",
  "iso-2022-jp-3": "iso-2022-jp",
  "us-ascii": "utf-8",
  ascii: "utf-8",
};

/** UTF-8 以外の charset の TextDecoder。UTF-8 や ASCII、知らない charset なら null。 */
function charsetDecoder(charset: string | null): TextDecoder | null {
  if (!charset) return null;
  let decoder: TextDecoder;
  try {
    decoder = new TextDecoder(CHARSET_ALIASES[charset] ?? charset);
  } catch {
    return null;
  }
  return decoder.encoding === "utf-8" ? null : decoder;
}

/** 8 ビットのバイトと ESC (ISO-2022 の切り替え) を含まないか。 */
function isPlainAscii(bytes: Uint8Array): boolean {
  for (const byte of bytes) {
    if (byte >= 0x80 || byte === 0x1b) return false;
  }
  return true;
}

function decodeUtf8(bytes: Uint8Array, start: number, end: number): string {
  return new TextDecoder("utf-8").decode(bytes.subarray(start, end));
}

/** 保存するときのファイル名 (件名 + .eml)。ファイル名に使えない文字は _ にする。 */
export function sourceFilename(subject: string): string {
  const base = subject
    // 改行やタブも空白にまとめる。
    .replace(/\s+/g, " ")
    // biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字はファイル名に使えないので取り除く
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .trim()
    // Windows では末尾のピリオドと空白を付けられない。
    .replace(/[. ]+$/, "");
  const short = Array.from(base).slice(0, 100).join("");
  return `${short || "message"}.eml`;
}

/** ソースの表示のショートカットキーの表記。割り当てているのはデスクトップ版だけ。 */
export function sourceShortcutLabel(): string | null {
  if (!isDesktopApp()) return null;
  return desktopPlatform() === "macos" ? "⌘U" : "Ctrl+U";
}
