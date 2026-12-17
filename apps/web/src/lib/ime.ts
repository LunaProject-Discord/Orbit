/**
 * 日本語などの変換 (IME) を確定するためのキー操作かどうか。
 *
 * 変換中は isComposing が true になる。ただし Safari (WebKit) では、変換を確定する Enter の
 * keydown が compositionend の後に届き、isComposing が false になる
 * (https://bugs.webkit.org/show_bug.cgi?id=165004)。macOS のデスクトップ版 (WKWebView) も同じ。
 * このときも keyCode は 229 になるので、それも変換の操作として扱う。
 */
export function isImeKey(event: {
  isComposing?: boolean;
  keyCode?: number;
}): boolean {
  return event.isComposing === true || event.keyCode === 229;
}

/**
 * Safari で変換を確定した Enter (isComposing は false、keyCode は 229) が、入力欄のフォームを
 * 送ってしまわないようにする (フォームの暗黙の送信は keydown の既定の動き)。変換は compositionend で
 * 確定し終えているので、既定の動きを止めても入力した文字には影響しない。
 * 止めたら true。
 */
export function preventImeEnterSubmit(event: KeyboardEvent): boolean {
  if (event.key !== "Enter" || event.isComposing || event.keyCode !== 229) {
    return false;
  }
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || !target.form) return false;
  event.preventDefault();
  return true;
}

/** preventImeEnterSubmit を画面全体で効かせる。止めるための関数を返す。 */
export function startImeEnterGuard(target: Window): () => void {
  const listener = (event: KeyboardEvent) => {
    preventImeEnterSubmit(event);
  };
  target.addEventListener("keydown", listener, true);
  return () => target.removeEventListener("keydown", listener, true);
}
