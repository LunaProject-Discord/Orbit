/**
 * 本文の文字を選んだときに、選んだ範囲の近くへ出す書式の小さなバー (Word のミニツールバーに近いもの) の判定。
 * 表示は components/mail/editor.tsx。
 */

/** 最後に選択を動かした手段。 */
export type SelectionInput = "mouse" | "pen" | "touch" | "keyboard";

export type SelectionBarState = {
  /** 入力欄が使えて、スマホアプリの中でもない。 */
  enabled: boolean;
  /** 入力欄にフォーカスがある。 */
  focused: boolean;
  /** 選択範囲が入力欄の中にあり、1 文字以上を選んでいる。 */
  selected: boolean;
  /** 入力欄の中でマウスのボタンを押したまま (ドラッグで選んでいる途中)。 */
  pointerDown: boolean;
  /** 最後に選択を動かした手段。 */
  input: SelectionInput | null;
  /** 右クリックや Esc で閉じたあと、次に選び直すまで出さない。 */
  suppressed: boolean;
  /** バーの中のメニュー (文字の大きさ・色) を開いている。 */
  childOpen: boolean;
  /** 今バーを出しているか。 */
  open: boolean;
};

/**
 * バーを出すか。
 * 指で選んだときは OS (スマホのブラウザー) の選択メニューが出るので出さない。
 * バーの中のメニューを開いている間は、フォーカスがメニューへ移っても今の状態を保つ。
 */
export function shouldShowSelectionBar(state: SelectionBarState): boolean {
  if (!state.enabled) return false;
  if (state.childOpen) return state.open;
  if (!state.focused || !state.selected) return false;
  if (state.pointerDown || state.suppressed) return false;
  return state.input !== "touch";
}

/** 押しても選択を変えないキー (これだけでは、閉じたバーをまた出せるようにしない)。 */
const PASSIVE_KEYS = new Set([
  "Escape",
  "Shift",
  "Control",
  "Alt",
  "Meta",
  "CapsLock",
  "ContextMenu",
  "Dead",
  "Unidentified",
]);

/** Esc や右クリックで閉じたバーを、このキーのあとならまた出してよいか。 */
export function keyClearsSuppression(key: string): boolean {
  return !PASSIVE_KEYS.has(key);
}
