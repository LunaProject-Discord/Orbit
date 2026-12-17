// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { linkBeforeCaret } from "@/lib/editor-autolink";

function editorWith(html: string): HTMLDivElement {
  const editor = document.createElement("div");
  editor.contentEditable = "true";
  editor.innerHTML = html;
  document.body.appendChild(editor);
  return editor;
}

/** 最初の文字のノードの offset にカーソルを置く。 */
function caretAt(editor: HTMLElement, offset: number, selector?: string) {
  const host = selector ? editor.querySelector(selector) : editor;
  const walker = document.createTreeWalker(host ?? editor, 4);
  const node = walker.nextNode();
  if (!node) throw new Error("文字がありません");
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  document.getSelection()?.removeAllRanges();
  document.getSelection()?.addRange(range);
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("linkBeforeCaret", () => {
  it("打った空白の前の URL を見つける (後ろの句読点は含めない)", () => {
    const text = "見て https://example.com/a. ";
    const editor = editorWith(`<p>${text}</p>`);
    caretAt(editor, text.length);
    const span = linkBeforeCaret(editor, 1);
    expect(span?.href).toBe("https://example.com/a");
    expect(text.slice(span?.start, span?.end)).toBe("https://example.com/a");
  });

  it("メールアドレスと www. で始まるものも見つける", () => {
    const editor = editorWith("<p>a@b.jp</p>");
    caretAt(editor, 6);
    expect(linkBeforeCaret(editor)?.href).toBe("mailto:a@b.jp");
    const www = editorWith("<p>www.example.org</p>");
    caretAt(www, 15);
    expect(linkBeforeCaret(www)?.href).toBe("https://www.example.org");
  });

  it("リンクの形でない語や、すでにリンクの中の文字はそのまま", () => {
    const editor = editorWith("<p>こんにちは </p>");
    caretAt(editor, 6);
    expect(linkBeforeCaret(editor, 1)).toBeNull();
    const linked = editorWith(
      '<p><a href="https://example.com">https://example.com</a></p>',
    );
    caretAt(linked, 19);
    expect(linkBeforeCaret(linked)).toBeNull();
    const code = editorWith("<pre>https://example.com</pre>");
    caretAt(code, 19);
    expect(linkBeforeCaret(code)).toBeNull();
  });

  it("語の途中 (カーソルの後ろに英数字が続く) では、カーソルまでの語で判断する", () => {
    const editor = editorWith("<p>https://example.comxyz</p>");
    caretAt(editor, 19);
    expect(linkBeforeCaret(editor)?.href).toBe("https://example.com");
  });
});
