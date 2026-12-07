// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  bodyFitOverride,
  bodyZoom,
  MIN_FIT_ZOOM,
  parseOverrides,
  resetBodyFitForTest,
  setBodyFitOverride,
  zoomStyle,
} from "@/lib/body-fit";

describe("bodyZoom", () => {
  it("幅に収まる本文は縮めない", () => {
    expect(bodyZoom({ natural: 300, available: 360, fit: true })).toBe(1);
  });

  it("横に長い本文は枠の幅まで縮める", () => {
    expect(bodyZoom({ natural: 600, available: 360, fit: true })).toBeCloseTo(
      0.6,
    );
  });

  it("縮めすぎない (MIN_FIT_ZOOM まで)", () => {
    expect(bodyZoom({ natural: 1200, available: 360, fit: true })).toBe(
      MIN_FIT_ZOOM,
    );
  });

  it("オフなら元の大きさのまま", () => {
    expect(bodyZoom({ natural: 600, available: 360, fit: false })).toBe(1);
  });
});

describe("zoomStyle", () => {
  it("1 なら指定しない。それ以外は切り捨てて 3 桁", () => {
    expect(zoomStyle(1)).toBe("");
    expect(zoomStyle(0.66666)).toBe("0.666");
    expect(zoomStyle(2)).toBe("2");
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
