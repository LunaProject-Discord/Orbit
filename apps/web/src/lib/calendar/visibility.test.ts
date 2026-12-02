// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { Calendar } from "@/lib/calendar/api";
import {
  applyVisibility,
  setCalendarVisibility,
  storedVisibility,
  VISIBILITY_KEY,
} from "@/lib/calendar/visibility";

const calendar = (id: string, visible: boolean) =>
  ({ id, visible }) as unknown as Calendar;

describe("カレンダーの表示 (端末ごと)", () => {
  beforeEach(() => window.localStorage.clear());

  it("切り替えていないカレンダーはサーバーの値、切り替えたものは端末の値を使う", () => {
    const list = [calendar("a", true), calendar("b", false)];
    expect(applyVisibility(list, storedVisibility())).toEqual(list);
    setCalendarVisibility([
      ["a", false],
      ["b", true],
    ]);
    expect(
      applyVisibility(list, storedVisibility()).map((item) => item.visible),
    ).toEqual([false, true]);
    expect(
      JSON.parse(window.localStorage.getItem(VISIBILITY_KEY) ?? ""),
    ).toEqual({ a: false, b: true });
  });

  it("値の変わらないカレンダーは同じオブジェクトのまま返す", () => {
    const a = calendar("a", true);
    setCalendarVisibility([["a", true]]);
    expect(applyVisibility([a], storedVisibility())[0]).toBe(a);
  });

  it("壊れた値は無視する", () => {
    window.localStorage.setItem(VISIBILITY_KEY, "[1,2");
    expect(storedVisibility()).toEqual({});
    window.localStorage.setItem(VISIBILITY_KEY, '{"a":"yes","b":false}');
    expect(storedVisibility()).toEqual({ b: false });
  });
});
