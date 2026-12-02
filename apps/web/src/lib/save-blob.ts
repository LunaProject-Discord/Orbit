import { saveFileDesktop } from "@/lib/desktop/app";
import { saveFileNative } from "@/lib/native/files";

/**
 * ファイルとして保存する。デスクトップ版 → スマホアプリ → ブラウザーの方法の順に試す。
 * アプリでは保存先を選ぶ画面を出して保存する。頼めなければ (古いアプリ) ブラウザーと同じ方法で。
 * ブラウザーには、中身は差出人が自由に決められるので種類は付けずに渡し、
 * このアプリのページとして開くことのないようにする。
 * スマホアプリの保存に失敗したときは例外を投げる (呼び出し側が知らせる)。
 */
export async function saveBlob(blob: Blob, filename: string, mimeType: string) {
  if ((await saveFileDesktop(blob, filename)) !== null) return;
  // Android の WebView は <a download> を保存できないので、アプリ側に渡す。
  if ((await saveFileNative(blob, filename, mimeType)) !== null) return;
  const url = URL.createObjectURL(
    new Blob([blob], { type: "application/octet-stream" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  // 保存が始まる前に消さないよう、少し待ってから解放する。
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
