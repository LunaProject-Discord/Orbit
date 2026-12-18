// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import {
  bodyFitOverride,
  bodyZoom,
  clampPinchScale,
  keepPoint,
  MAX_PINCH_SCALE,
  MIN_FIT_ZOOM,
  parseOverrides,
  pinchOffset,
  resetBodyFitForTest,
  rubberPinchScale,
  setBodyFitOverride,
  wheelZoomFactor,
  zoomStyle,
} from "@/lib/body-fit";

describe("指での拡大", () => {
  it("倍率は等倍〜MAX_PINCH_SCALE に収める", () => {
    expect(clampPinchScale(0.5)).toBe(1);
    expect(clampPinchScale(2)).toBe(2);
    expect(clampPinchScale(10)).toBe(MAX_PINCH_SCALE);
    expect(clampPinchScale(Number.NaN)).toBe(1);
  });

  it("指の間の位置が同じ場所に残るよう、スクロール位置を決める", () => {
    // 等倍で 100px の位置は、2 倍にすると 200px に動くので、その分スクロールする。
    expect(keepPoint(0, 100, 1, 2)).toBe(100);
    expect(keepPoint(100, 100, 2, 1)).toBe(0);
    expect(keepPoint(10, 100, 2, 1)).toBe(0);
  });

  it("範囲の外へは引っ張られるように小さく動く", () => {
    expect(rubberPinchScale(2)).toBe(2);
    expect(rubberPinchScale(1)).toBe(1);
    const under = rubberPinchScale(0.5);
    expect(under).toBeGreaterThan(0.5);
    expect(under).toBeLessThan(1);
    const over = rubberPinchScale(MAX_PINCH_SCALE * 2);
    expect(over).toBeGreaterThan(MAX_PINCH_SCALE);
    expect(over).toBeLessThan(MAX_PINCH_SCALE * 2);
    expect(rubberPinchScale(Number.NaN)).toBe(1);
  });

  it("ピンチの途中は、押さえた中身が指の間に来るようにずらし、範囲に収める", () => {
    // 枠の左上が画面の 10px、中身の 100px の位置を 2 倍にして指の間 (150px) に置く。
    expect(
      pinchOffset({
        point: 100,
        finger: 150,
        origin: 10,
        scale: 2,
        min: -1000,
        max: 0,
      }),
    ).toBe(-60);
    // スクロールで再現できない向き (左端より右) へは動かさない。
    expect(
      pinchOffset({
        point: 10,
        finger: 150,
        origin: 0,
        scale: 2,
        min: -400,
        max: 0,
      }),
    ).toBe(0);
    expect(
      pinchOffset({
        point: 400,
        finger: 0,
        origin: 0,
        scale: 2,
        min: -400,
        max: 0,
      }),
    ).toBe(-400);
  });

  it("マウスのホイールは 1 目盛りで約 1.1 倍、トラックパッドは細かく", () => {
    expect(wheelZoomFactor(-100, 0)).toBeCloseTo(Math.exp(0.1));
    expect(wheelZoomFactor(-3, 1)).toBeCloseTo(Math.exp(0.1));
    expect(wheelZoomFactor(2, 0)).toBeCloseTo(Math.exp(-0.02));
  });
});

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
