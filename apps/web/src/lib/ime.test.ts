// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { isImeKey, preventImeEnterSubmit } from "./ime";

describe("isImeKey", () => {
  it("変換中の操作を見分ける", () => {
    expect(isImeKey({ isComposing: true, keyCode: 13 })).toBe(true);
  });

  it("Safari で確定の Enter が isComposing false・keyCode 229 で来ても変換の操作とみなす", () => {
    expect(isImeKey({ isComposing: false, keyCode: 229 })).toBe(true);
  });

  it("ふつうの Enter は変換の操作ではない", () => {
    expect(isImeKey({ isComposing: false, keyCode: 13 })).toBe(false);
    expect(isImeKey({})).toBe(false);
  });
});

describe("preventImeEnterSubmit", () => {
  function press(
    target: EventTarget,
    init: KeyboardEventInit & { keyCode?: number },
  ) {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      ...init,
    });
    if (init.keyCode !== undefined) {
      Object.defineProperty(event, "keyCode", { value: init.keyCode });
    }
    Object.defineProperty(event, "target", { value: target });
    return event;
  }

  it("フォームの入力欄で、変換を確定した Enter (keyCode 229) の既定の動きを止める", () => {
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.append(input);
    const event = press(input, { key: "Enter", keyCode: 229 });
    expect(preventImeEnterSubmit(event)).toBe(true);
    expect(event.defaultPrevented).toBe(true);
  });

  it("ふつうの Enter やフォームの外の欄はそのまま", () => {
    const form = document.createElement("form");
    const input = document.createElement("input");
    form.append(input);
    expect(
      preventImeEnterSubmit(press(input, { key: "Enter", keyCode: 13 })),
    ).toBe(false);
    const alone = document.createElement("input");
    expect(
      preventImeEnterSubmit(press(alone, { key: "Enter", keyCode: 229 })),
    ).toBe(false);
  });
});
