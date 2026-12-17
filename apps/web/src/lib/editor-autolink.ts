/**
 * 作成画面の本文で、打ち込んだり貼り付けたりした URL とメールアドレスを自動でリンクにする (Outlook と同じ)。
 * - 空白・Enter・Shift+Enter を打ったとき、その直前の語がリンクの形ならリンクにする。
 * - 貼り付けた文字の中の URL とメールアドレスをリンクにする (insertTextWithLinks)。
 * 見つけ方は表示のときと同じ (lib/linkify.ts)。リンクはブラウザーの編集機能 (createLink) で付けるので、
 * 直後に元に戻す (Ctrl+Z / ⌘+Z) と、リンクだけを外せる。どれもブラウザーでのみ動く。
 */
import { editorRange } from "@/lib/editor-format";
import { findLinks, mayContainLinks } from "@/lib/linkify";

/** リンクにする文字の範囲。 */
export type LinkSpan = { node: Text; start: number; end: number; href: string };

/** 文字列の中のリンクの位置 (始まりと終わり)。 */
function linkOffsets(
  text: string,
): { start: number; end: number; href: string }[] {
  if (!mayContainLinks(text)) return [];
  const found: { start: number; end: number; href: string }[] = [];
  let offset = 0;
  for (const part of findLinks(text)) {
    if (part.kind === "link") {
      found.push({
        start: offset,
        end: offset + part.text.length,
        href: part.href,
      });
    }
    offset += part.text.length;
  }
  return found;
}

/** リンクやコードの中の文字は、リンクにしない。 */
function insideLinkOrCode(node: Node, editor: HTMLElement): boolean {
  const element = node.parentElement;
  const found = element?.closest("a, pre, code");
  return !!found && editor.contains(found);
}

/**
 * カーソルの直前 (skip 文字だけ前。打った空白を飛ばすとき 1) で終わる語が、リンクの形ならその範囲。
 * 語の後ろに付いた句読点 (「https://example.com.」の . など) はリンクに含めない。
 */
export function linkBeforeCaret(
  editor: HTMLElement,
  skip = 0,
): LinkSpan | null {
  const range = editorRange(editor);
  if (!range?.collapsed) return null;
  let node: Node | null = range.startContainer;
  let offset = range.startOffset;
  if (node.nodeType !== 3) {
    // 要素の中の位置なら、その直前の文字 (行の最後など) を見る。
    const before: Node | null = node.childNodes[offset - 1] ?? null;
    if (!before || before.nodeType !== 3) return null;
    node = before;
    offset = (before as Text).data.length;
  }
  const text = node as Text;
  const end = offset - skip;
  if (end <= 0 || insideLinkOrCode(text, editor)) return null;
  const head = text.data.slice(0, end);
  const word = /[^\s\u3000]+$/.exec(head);
  if (!word) return null;
  const links = linkOffsets(word[0]);
  const last = links.at(-1);
  if (!last) return null;
  // 語の最後のリンクで、後ろには句読点などしか残っていないものだけ (打ち終えた語)。
  const rest = word[0].slice(last.end);
  if (/[A-Za-z0-9]/.test(rest)) return null;
  return {
    node: text,
    start: word.index + last.start,
    end: word.index + last.end,
    href: last.href,
  };
}

/** 範囲の文字をリンクにする (元に戻せるよう createLink で)。カーソルは呼び出し側で置き直す。 */
export function applyLink(span: LinkSpan): boolean {
  const doc = span.node.ownerDocument;
  const selection = doc.getSelection();
  if (!selection) return false;
  const range = doc.createRange();
  range.setStart(span.node, span.start);
  range.setEnd(span.node, span.end);
  selection.removeAllRanges();
  selection.addRange(range);
  return doc.execCommand("createLink", false, span.href);
}

/**
 * カーソルの直前の語をリンクにして、カーソルを元の位置 (打った空白の後ろなど) に戻す。
 * リンクにしたら true。
 */
export function linkWordBeforeCaret(editor: HTMLElement, skip = 0): boolean {
  const span = linkBeforeCaret(editor, skip);
  if (!span) return false;
  const doc = editor.ownerDocument;
  // カーソルの位置を、リンクにしても動かない形 (リンクの後ろの文字からの位置) で覚える。
  const range = editorRange(editor);
  const caret = range ? range.cloneRange() : null;
  if (!applyLink(span)) return false;
  const selection = doc.getSelection();
  if (caret && selection) {
    selection.removeAllRanges();
    selection.addRange(caret);
  }
  return true;
}

/**
 * 文字を貼り付け、その中の URL とメールアドレスをリンクにする。文字は insertText で入れ、
 * リンクの部分は入れるたびに createLink で包み、カーソルをリンクの後ろへ出してから続きを入れる
 * (後から探してまとめて包むと、ブラウザーが文字のノードを置き換えて位置がずれるため)。
 */
export function insertTextWithLinks(editor: HTMLElement, text: string): void {
  const doc = editor.ownerDocument;
  const parts = mayContainLinks(text)
    ? findLinks(text)
    : [{ kind: "text" as const, text }];
  for (const part of parts) {
    doc.execCommand("insertText", false, part.text);
    if (part.kind !== "link") continue;
    const range = editorRange(editor);
    const node = range?.startContainer;
    if (
      !range?.collapsed ||
      !node ||
      node.nodeType !== 3 ||
      range.startOffset < part.text.length ||
      insideLinkOrCode(node, editor)
    ) {
      continue;
    }
    const end = range.startOffset;
    if (
      !applyLink({
        node: node as Text,
        start: end - part.text.length,
        end,
        href: part.href,
      })
    ) {
      continue;
    }
    // カーソルをリンクの後ろへ出す (続きの文字がリンクに入らないように)。
    const selection = doc.getSelection();
    const anchor = selection?.focusNode?.parentElement?.closest("a");
    if (!selection || !anchor || !editor.contains(anchor)) continue;
    const after = doc.createRange();
    after.setStartAfter(anchor);
    after.collapse(true);
    selection.removeAllRanges();
    selection.addRange(after);
  }
}
