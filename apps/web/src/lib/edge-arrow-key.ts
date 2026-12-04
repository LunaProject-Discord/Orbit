type ArrowKeyEvent = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  preventDefault: () => void;
  currentTarget: {
    selectionStart: number | null;
    selectionEnd: number | null;
    value: string;
  };
};

/**
 * 入力欄の端 (先頭で ←、末尾で →) で押された矢印キーを、欄の中で止める。止めたら true。
 *
 * Android (Chromium / WebView) では、カーソルがそれ以上動けない矢印キーをページが止めないと、
 * フォーカスが隣の要素へ移る (キーボードの矢印キーで欄の外へ出てしまい、検索欄が閉じる)。
 * 端ではカーソルは動かないので、ほかの環境で止めても見た目は変わらない。
 * 文字を選んでいるとき (← → で選択を畳む) と、Ctrl / Alt / ⌘ との組み合わせ
 * (単語単位の移動や、Alt+← の「戻る」など) はそのままにする。
 */
export function keepEdgeArrowKey(event: ArrowKeyEvent): boolean {
  if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return false;
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  const { selectionStart, selectionEnd, value } = event.currentTarget;
  if (selectionStart === null || selectionStart !== selectionEnd) return false;
  const atEdge =
    event.key === "ArrowLeft"
      ? selectionStart === 0
      : selectionStart >= value.length;
  if (!atEdge) return false;
  event.preventDefault();
  return true;
}
