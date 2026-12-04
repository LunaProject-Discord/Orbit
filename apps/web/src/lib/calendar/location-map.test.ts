import { describe, expect, it } from "vitest";
import { mapAppUrl, project, tilesFor } from "@/lib/calendar/location-map";

describe("地図の位置の計算", () => {
  it("緯度・経度を世界全体の地図の上の位置にする", () => {
    expect(project(0, 0, 0)).toEqual({ x: 128, y: 128 });
    // 東京駅 (35.6812, 139.7671) は、拡大率 15 でタイル (29105, 12903) の中にある。
    const tokyo = project(35.6812, 139.7671, 15);
    expect(Math.floor(tokyo.x / 256)).toBe(29105);
    expect(Math.floor(tokyo.y / 256)).toBe(12903);
  });

  it("枠を覆うタイルを並べ、中心に場所が来るように置く", () => {
    const tiles = tilesFor(35.6812, 139.7671, 15, 400, 144);
    const center = project(35.6812, 139.7671, 15);
    const own = tiles.find(
      (tile) =>
        tile.x === Math.floor(center.x / 256) &&
        tile.y === Math.floor(center.y / 256),
    );
    expect(own).toBeDefined();
    if (!own) return;
    expect(own.left + (center.x % 256)).toBeCloseTo(200);
    expect(own.top + (center.y % 256)).toBeCloseTo(72);
    // 400 × 144 は横 2〜3 枚、縦 1〜2 枚で覆える。
    expect(tiles.length).toBeGreaterThanOrEqual(2);
    expect(tiles.length).toBeLessThanOrEqual(6);
  });

  it("経度 180 度をまたぐときは反対側のタイルを使い、南北の端より外は並べない", () => {
    const tiles = tilesFor(0, 179.99, 2, 600, 2000);
    expect(tiles.every((tile) => tile.x >= 0 && tile.x < 4)).toBe(true);
    expect(tiles.every((tile) => tile.y >= 0 && tile.y < 4)).toBe(true);
    expect(tiles.some((tile) => tile.x === 0)).toBe(true);
  });

  it("地図アプリは座標で開く", () => {
    expect(mapAppUrl(35.6812, 139.7671)).toBe(
      "https://www.google.com/maps/search/?api=1&query=35.681200,139.767100",
    );
  });
});
