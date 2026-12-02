import { describe, expect, it } from "vitest";
import {
  layoutBars,
  layoutTimed,
  layoutWeekRows,
  monthCellRows,
  monthDayRows,
} from "@/lib/calendar/layout";

describe("layoutTimed", () => {
  it("重ならない予定は 1 列", () => {
    const placed = layoutTimed([
      { id: "a", start: 600, end: 660 },
      { id: "b", start: 660, end: 720 },
    ]);
    expect(placed.map((p) => [p.id, p.column, p.columns])).toEqual([
      ["a", 0, 1],
      ["b", 0, 1],
    ]);
  });

  it("重なる予定は列を分け、かたまりごとに列の数を決める", () => {
    const placed = layoutTimed([
      { id: "a", start: 900, end: 960 },
      { id: "b", start: 930, end: 990 },
      { id: "c", start: 960, end: 1020 },
      { id: "d", start: 1080, end: 1140 },
    ]);
    expect(placed.map((p) => [p.id, p.column, p.columns])).toEqual([
      ["a", 0, 2],
      ["b", 1, 2],
      ["c", 0, 2],
      ["d", 0, 1],
    ]);
  });

  it("長さ 0 の予定も重なりを見る", () => {
    const placed = layoutTimed([
      { id: "a", start: 600, end: 600 },
      { id: "b", start: 610, end: 640 },
    ]);
    expect(placed.map((p) => p.column)).toEqual([0, 1]);
  });
});

describe("layoutBars", () => {
  it("重なる帯は別の段に、空いた段は使い回す", () => {
    const placed = layoutBars([
      { id: "trip", from: 5, to: 6 },
      { id: "holiday", from: 1, to: 1 },
      { id: "week", from: 0, to: 6 },
      { id: "short", from: 2, to: 3 },
    ]);
    expect(Object.fromEntries(placed.map((p) => [p.id, p.lane]))).toEqual({
      week: 0,
      holiday: 1,
      short: 1,
      trip: 1,
    });
  });
});

describe("layoutWeekRows", () => {
  it("帯を上の段に置き、1 日の予定はその日の空いた段に詰める", () => {
    const placed = layoutWeekRows(
      [
        { id: "long", from: 0, to: 6 },
        { id: "mid", from: 2, to: 3 },
      ],
      [
        { id: "a", day: 0 },
        { id: "b", day: 2 },
        { id: "c", day: 0 },
      ],
    );
    const lane = (id: string) => placed.find((item) => item.id === id)?.lane;
    expect([
      lane("long"),
      lane("mid"),
      lane("a"),
      lane("b"),
      lane("c"),
    ]).toEqual([0, 1, 1, 2, 2]);
  });
});

describe("monthCellRows", () => {
  it("枠が高いほど、並べられる行が増える", () => {
    expect(monthCellRows(121, 30, 3, 22)).toBe(4);
    expect(monthCellRows(200, 30, 3, 22)).toBe(7);
    expect(monthCellRows(99, 30, 3, 22)).toBe(3);
  });

  it("どんなに低くても 1 行は出す", () => {
    expect(monthCellRows(40, 30, 3, 22)).toBe(1);
    expect(monthCellRows(0, 30, 3, 22)).toBe(1);
  });
});

describe("monthDayRows", () => {
  it("入るかぎり、すべて出す", () => {
    expect(monthDayRows([0, 1], 3, 5)).toEqual({
      lanes: 2,
      timed: 3,
      hidden: 0,
    });
    expect(monthDayRows([0, 1, 2, 3], 0, 4)).toEqual({
      lanes: 4,
      timed: 0,
      hidden: 0,
    });
    expect(monthDayRows([], 6, 6)).toEqual({ lanes: 0, timed: 6, hidden: 0 });
  });

  it("入りきらないときだけ、最後の 1 行を「ほか n 件」に使う", () => {
    expect(monthDayRows([0], 5, 4)).toEqual({ lanes: 1, timed: 2, hidden: 3 });
    expect(monthDayRows([0, 1, 2, 3, 4], 2, 4)).toEqual({
      lanes: 3,
      timed: 0,
      hidden: 4,
    });
    expect(monthDayRows([], 3, 1)).toEqual({ lanes: 0, timed: 0, hidden: 3 });
  });

  it("上の段が空いていても、帯の段の下から時刻付きの予定を並べる", () => {
    // 2 段目にだけ帯がかかる日。帯の段は 3 つ分の高さを使う。
    expect(monthDayRows([2], 2, 4)).toEqual({ lanes: 3, timed: 0, hidden: 2 });
    expect(monthDayRows([2], 1, 4)).toEqual({ lanes: 3, timed: 1, hidden: 0 });
  });
});
