// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Editor } from "@/components/mail/editor";

let root: Root;
let container: HTMLDivElement;
const editorRef = createRef<HTMLDivElement>();

function render(disabled = false) {
  act(() => {
    root.render(
      <Editor
        editorRef={editorRef}
        initialHtml="<div>こんにちは、世界</div>"
        disabled={disabled}
        onChange={() => {}}
        toolbar={(format) => <div>{format}</div>}
      />,
    );
  });
}

function bar() {
  return document.querySelector('[aria-label="選んだ文字の書式"]');
}

/** 入力欄の文字を選ぶ (指定した手段で押して離す)。 */
async function select(pointerType = "mouse", button = 0) {
  const editor = editorRef.current as HTMLDivElement;
  await act(async () => {
    editor.focus();
    editor.dispatchEvent(
      new PointerEvent("pointerdown", { bubbles: true, pointerType, button }),
    );
    const text = editor.querySelector("div")?.firstChild as Text;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 5);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    document.dispatchEvent(new Event("selectionchange"));
    document.dispatchEvent(
      new PointerEvent("pointerup", { bubbles: true, pointerType, button }),
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  window.getSelection()?.removeAllRanges();
});

describe("選んだ文字の近くの書式バー", () => {
  it("マウスで文字を選ぶと出て、選択を外すと消える", async () => {
    render();
    expect(bar()).toBeNull();
    await select();
    expect(bar()).not.toBeNull();
    expect(bar()?.querySelector('[aria-label="太字"]')).not.toBeNull();
    expect(bar()?.querySelector('[aria-label="リンク"]')).not.toBeNull();

    await act(async () => {
      const selection = window.getSelection();
      selection?.collapseToEnd();
      document.dispatchEvent(new Event("selectionchange"));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(bar()?.hasAttribute("data-open") ?? false).toBe(false);
  });

  it("指で選んだときは出さない (OS の選択メニューに任せる)", async () => {
    render();
    await select("touch");
    expect(bar()).toBeNull();
  });

  it("右クリックのメニューとは重ねない", async () => {
    render();
    await select();
    expect(bar()).not.toBeNull();
    await act(async () => {
      editorRef.current?.dispatchEvent(
        new MouseEvent("contextmenu", { bubbles: true, button: 2 }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(bar()?.hasAttribute("data-open") ?? false).toBe(false);
  });

  it("入力欄が使えないときは出さない", async () => {
    render(true);
    await select();
    expect(bar()).toBeNull();
  });
});
