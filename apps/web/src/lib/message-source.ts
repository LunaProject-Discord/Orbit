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

/**
 * 原文のバイト列を文字にする。メールの見出しは ASCII で、本文も多くは base64 や
 * quoted-printable なので、UTF-8 として読む。8 ビットのまま入った UTF-8 の本文や見出しも
 * そのまま読める。UTF-8 として読めないバイトは置き換え文字 (U+FFFD) になる。
 */
export function decodeSource(bytes: Uint8Array): string {
  return new TextDecoder("utf-8").decode(bytes);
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
