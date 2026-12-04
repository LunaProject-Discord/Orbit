import { describe, expect, it, vi } from "vitest";
import { createMapTiles, loadMapTileConfig } from "./map-tiles.js";

function server(status = 200, type = "image/png") {
  return vi.fn(
    async (_url: URL | RequestInfo, _init?: RequestInit) =>
      new Response(new Uint8Array([1, 2, 3]), {
        status,
        headers: { "Content-Type": type },
      }),
  );
}

describe("地図の画像", () => {
  it("既定は OpenStreetMap のタイルで出典を付け、MAP_TILES=off で止める", () => {
    const config = loadMapTileConfig({});
    expect(config.enabled).toBe(true);
    expect(config.urlTemplate).toBe(
      "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    );
    expect(config.attribution).toBe("© OpenStreetMap contributors");
    expect(loadMapTileConfig({ MAP_TILES: "off" }).enabled).toBe(false);
    expect(
      loadMapTileConfig({
        MAP_TILE_URL: "https://tiles.example.com/{z}/{x}/{y}.png",
        MAP_TILE_ATTRIBUTION: "© Example",
      }).attribution,
    ).toBe("© Example");
  });

  it("取得したタイルは覚えておき、同時の要求も 1 回にまとめる", async () => {
    const fetch = server();
    const tiles = createMapTiles(loadMapTileConfig({}), { fetch });
    const [a, b] = await Promise.all([
      tiles.get("u", 15, 29105, 12903),
      tiles.get("v", 15, 29105, 12903),
    ]);
    await tiles.get("u", 15, 29105, 12903);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toBe(
      "https://tile.openstreetmap.org/15/29105/12903.png",
    );
    expect(
      new Headers(fetch.mock.calls[0]?.[1]?.headers).get("User-Agent"),
    ).toContain("orbit");
    expect("body" in a && a.contentType).toBe("image/png");
    expect(b).toEqual(a);
  });

  it("範囲外の番号・止めているとき・画像でない応答は断る", async () => {
    const tiles = createMapTiles(loadMapTileConfig({}), { fetch: server() });
    expect(await tiles.get("u", 2, 4, 0)).toEqual({ error: "bad_request" });
    expect(await tiles.get("u", 20, 0, 0)).toEqual({ error: "bad_request" });
    const off = createMapTiles(loadMapTileConfig({ MAP_TILES: "off" }));
    expect(await off.get("u", 1, 0, 0)).toEqual({ error: "disabled" });
    const html = createMapTiles(loadMapTileConfig({}), {
      fetch: server(200, "text/html"),
    });
    expect(await html.get("u", 1, 0, 0)).toEqual({ error: "unavailable" });
  });

  it("利用者ごとに 1 分あたりの取得を絞る", async () => {
    let time = 0;
    const tiles = createMapTiles(loadMapTileConfig({}), {
      fetch: server(),
      now: () => time,
    });
    for (let i = 0; i < 120; i++) {
      expect(await tiles.get("u", 10, i, 0)).toHaveProperty("body");
    }
    expect(await tiles.get("u", 10, 500, 0)).toEqual({
      error: "rate_limited",
    });
    // 覚えているタイルは数えない。
    expect(await tiles.get("u", 10, 0, 0)).toHaveProperty("body");
    time += 60_000;
    expect(await tiles.get("u", 10, 500, 0)).toHaveProperty("body");
  });
});
