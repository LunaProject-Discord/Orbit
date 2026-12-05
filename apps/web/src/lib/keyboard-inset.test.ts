import { describe, expect, it } from "vitest";
import { keyboardOverlap } from "./keyboard-inset";

describe("keyboardOverlap", () => {
  it("見えている領域が縮んでいなければ 0", () => {
    expect(keyboardOverlap(800, { height: 800, offsetTop: 0 })).toBe(0);
  });
  it("下が隠れている分を返す", () => {
    expect(keyboardOverlap(800, { height: 500, offsetTop: 0 })).toBe(300);
  });
  it("上へずれている分は隠れた高さに含めない", () => {
    expect(keyboardOverlap(800, { height: 500, offsetTop: 300 })).toBe(0);
  });
  it("1px 未満の誤差は無視する", () => {
    expect(keyboardOverlap(800, { height: 799.6, offsetTop: 0 })).toBe(0);
  });
});
