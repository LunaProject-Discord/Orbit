// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  bodyFitOverride,
  bodyZoom,
  keepFocus,
  MAX_PINCH_ZOOM,
  MIN_FIT_ZOOM,
  parseOverrides,
  resetBodyFitForTest,
  setBodyFitOverride,
  zoomStyle,
} from "@/lib/body-fit";

describe("bodyZoom", () => {
  it("幅に収まる本文は縮めない", () => {
    expect(
      bodyZoom({ natural: 300, available: 360, fit: true, scale: 1 }).zoom,
    ).toBe(1);
  });

  it("横に長い本文は枠の幅まで縮める", () => {
    const result = bodyZoom({
      natural: 600,
      available: 360,
      fit: true,
      scale: 1,
    });
    expect(result.zoom).toBeCloseTo(0.6);
    expect(result.min).toBeCloseTo(0.6);
  });

  it("縮めすぎない (MIN_FIT_ZOOM まで) が、指では幅に収まるまで縮められる", () => {
    const fitted = bodyZoom({
      natural: 1200,
      available: 360,
      fit: true,
      scale: 1,
    });
    expect(fitted.zoom).toBe(MIN_FIT_ZOOM);
    expect(fitted.min).toBeCloseTo(0.3);
    const pinched = bodyZoom({
      natural: 1200,
      available: 360,
      fit: true,
      scale: 0.1,
    });
    expect(pinched.zoom).toBeCloseTo(0.3);
  });

  it("オフなら元の大きさのまま。指では幅に収まるまで縮められる", () => {
    const off = bodyZoom({
      natural: 600,
      available: 360,
      fit: false,
      scale: 1,
    });
    expect(off.zoom).toBe(1);
    expect(
      bodyZoom({ natural: 600, available: 360, fit: false, scale: 0.1 }).zoom,
    ).toBeCloseTo(0.6);
  });

  it("広げるのは MAX_PINCH_ZOOM まで", () => {
    expect(
      bodyZoom({ natural: 300, available: 360, fit: true, scale: 10 }).zoom,
    ).toBe(MAX_PINCH_ZOOM);
  });
});

describe("zoomStyle", () => {
  it("1 なら指定しない。それ以外は切り捨てて 3 桁", () => {
    expect(zoomStyle(1)).toBe("");
    expect(zoomStyle(0.66666)).toBe("0.666");
    expect(zoomStyle(2)).toBe("2");
  });
});

describe("keepFocus", () => {
  it("指の間の位置が同じ場所に残るよう、スクロール位置を決める", () => {
    // 100px スクロールした枠の 50px の位置 (中身の 150px) を 2 倍にすると、中身の 300px が 50px に来る。
    expect(keepFocus(100, 50, 2)).toBe(250);
    expect(keepFocus(0, 10, 0.5)).toBe(0);
  });
});

describe("メールごとの切り替え", () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetBodyFitForTest();
  });

  it("選んだ値を覚え、設定と同じ値を選んだら消す", () => {
    expect(bodyFitOverride("a")).toBeNull();
    setBodyFitOverride("a", false, true);
    expect(bodyFitOverride("a")).toBe(false);
    expect(
      JSON.parse(window.localStorage.getItem("mail.body-fit.v1") ?? "[]"),
    ).toEqual([["a", false]]);
    setBodyFitOverride("a", true, true);
    expect(bodyFitOverride("a")).toBeNull();
    expect(window.localStorage.getItem("mail.body-fit.v1")).toBeNull();
  });

  it("形の合わない値は捨て、古いものから 500 件までにする", () => {
    expect(parseOverrides('[["a",false],["b",1],"c",["d",true]]')).toEqual([
      ["a", false],
      ["d", true],
    ]);
    expect(parseOverrides("not json")).toEqual([]);
    const many = Array.from({ length: 510 }, (_, i) => [`m${i}`, false]);
    const parsed = parseOverrides(JSON.stringify(many));
    expect(parsed).toHaveLength(500);
    expect(parsed[0]?.[0]).toBe("m10");
  });
});
