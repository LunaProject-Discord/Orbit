import { describe, expect, it, vi } from "vitest";
import { keepEdgeArrowKey } from "./edge-arrow-key";

function press(
  key: string,
  value: string,
  start: number,
  end = start,
  modifiers: Partial<{
    shiftKey: boolean;
    ctrlKey: boolean;
    metaKey: boolean;
    altKey: boolean;
  }> = {},
) {
  const preventDefault = vi.fn();
  const kept = keepEdgeArrowKey({
    key,
    shiftKey: false,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    ...modifiers,
    preventDefault,
    currentTarget: { selectionStart: start, selectionEnd: end, value },
  });
  return { kept, prevented: preventDefault.mock.calls.length > 0 };
}

describe("keepEdgeArrowKey", () => {
  it("末尾で → を止める", () => {
    expect(press("ArrowRight", "abc", 3)).toEqual({
      kept: true,
      prevented: true,
    });
  });
  it("先頭で ← を止める", () => {
    expect(press("ArrowLeft", "abc", 0)).toEqual({
      kept: true,
      prevented: true,
    });
  });
  it("空の欄では ← → の両方を止める", () => {
    expect(press("ArrowLeft", "", 0).kept).toBe(true);
    expect(press("ArrowRight", "", 0).kept).toBe(true);
  });
  it("Shift との組み合わせも端なら止める", () => {
    expect(press("ArrowRight", "abc", 3, 3, { shiftKey: true }).kept).toBe(
      true,
    );
  });
  it("途中ではカーソルを動かす", () => {
    expect(press("ArrowRight", "abc", 1)).toEqual({
      kept: false,
      prevented: false,
    });
    expect(press("ArrowLeft", "abc", 3)).toEqual({
      kept: false,
      prevented: false,
    });
  });
  it("文字を選んでいるときは止めない", () => {
    expect(press("ArrowRight", "abc", 0, 3).kept).toBe(false);
    expect(press("ArrowLeft", "abc", 0, 3).kept).toBe(false);
  });
  it("Ctrl / Alt / ⌘ との組み合わせは止めない", () => {
    expect(press("ArrowLeft", "abc", 0, 0, { altKey: true }).kept).toBe(false);
    expect(press("ArrowRight", "abc", 3, 3, { ctrlKey: true }).kept).toBe(
      false,
    );
    expect(press("ArrowRight", "abc", 3, 3, { metaKey: true }).kept).toBe(
      false,
    );
  });
  it("矢印以外のキーは扱わない", () => {
    expect(press("ArrowDown", "abc", 3).kept).toBe(false);
  });
});
