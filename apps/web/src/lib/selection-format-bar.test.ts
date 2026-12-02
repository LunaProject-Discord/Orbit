import { describe, expect, it } from "vitest";
import {
  keyClearsSuppression,
  type SelectionBarState,
  shouldShowSelectionBar,
} from "./selection-format-bar";

const base: SelectionBarState = {
  enabled: true,
  focused: true,
  selected: true,
  pointerDown: false,
  input: "mouse",
  suppressed: false,
  childOpen: false,
  open: false,
};

describe("shouldShowSelectionBar", () => {
  it("マウスやキーボードで文字を選んだら出す", () => {
    expect(shouldShowSelectionBar(base)).toBe(true);
    expect(shouldShowSelectionBar({ ...base, input: "keyboard" })).toBe(true);
    expect(shouldShowSelectionBar({ ...base, input: "pen" })).toBe(true);
  });

  it("指で選んだときは OS のメニューに任せて出さない", () => {
    expect(shouldShowSelectionBar({ ...base, input: "touch" })).toBe(false);
  });

  it("使えないとき・フォーカスが無いとき・選んでいないときは出さない", () => {
    expect(shouldShowSelectionBar({ ...base, enabled: false })).toBe(false);
    expect(shouldShowSelectionBar({ ...base, focused: false })).toBe(false);
    expect(shouldShowSelectionBar({ ...base, selected: false })).toBe(false);
  });

  it("ドラッグの途中と、右クリック・Esc のあとは出さない", () => {
    expect(shouldShowSelectionBar({ ...base, pointerDown: true })).toBe(false);
    expect(shouldShowSelectionBar({ ...base, suppressed: true })).toBe(false);
  });

  it("バーの中のメニューを開いている間は今の状態を保つ", () => {
    const menu = { ...base, childOpen: true, focused: false };
    expect(shouldShowSelectionBar({ ...menu, open: true })).toBe(true);
    expect(shouldShowSelectionBar({ ...menu, open: false })).toBe(false);
    expect(
      shouldShowSelectionBar({ ...menu, open: true, enabled: false }),
    ).toBe(false);
  });
});

describe("keyClearsSuppression", () => {
  it("Esc や修飾キーだけでは、また出さない", () => {
    for (const key of ["Escape", "Shift", "Control", "Meta", "ContextMenu"]) {
      expect(keyClearsSuppression(key)).toBe(false);
    }
  });

  it("選択を動かすキーのあとは、また出してよい", () => {
    for (const key of ["ArrowLeft", "a", "Home", "End"]) {
      expect(keyClearsSuppression(key)).toBe(true);
    }
  });
});
