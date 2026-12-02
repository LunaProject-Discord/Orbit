import { describe, expect, it } from "vitest";
import {
  DEFAULT_DOUBLE_CLICK_MS,
  doubleClickMs,
  loadDoubleClickMs,
  toDoubleClickMs,
} from "./double-click";

describe("toDoubleClickMs", () => {
  it("範囲内の数だけを受け付ける", () => {
    expect(toDoubleClickMs(500)).toBe(500);
    expect(toDoubleClickMs(499.6)).toBe(500);
    expect(toDoubleClickMs(0)).toBeNull();
    expect(toDoubleClickMs(60000)).toBeNull();
    expect(toDoubleClickMs(null)).toBeNull();
    expect(toDoubleClickMs("500")).toBeNull();
  });
});

describe("loadDoubleClickMs", () => {
  it("読めなければ既定の値のまま、読めたらその値を使う", async () => {
    expect(doubleClickMs()).toBe(DEFAULT_DOUBLE_CLICK_MS);
    await loadDoubleClickMs(async () => null);
    expect(doubleClickMs()).toBe(DEFAULT_DOUBLE_CLICK_MS);
    await loadDoubleClickMs(async () => 500);
    expect(doubleClickMs()).toBe(500);
    // 読めなくなっても、前に読めた値を使い続ける。
    await loadDoubleClickMs(async () => null);
    expect(doubleClickMs()).toBe(500);
  });
});
