import { Hono } from "hono";
import { describe, expect, it, vi } from "vitest";
import type { AppEnv } from "../context.js";
import { createMapTiles, loadMapTileConfig } from "../lib/map-tiles.js";
import type { Place, PlaceSearchService } from "../lib/place-search.js";
import { embedUrl, placeRoutes } from "./places.js";

const station: Place = {
  id: "N1",
  name: "東京駅",
  address: "〒100-0005 東京都千代田区丸の内一丁目",
  label: "東京駅, 〒100-0005 東京都千代田区丸の内一丁目",
  lat: 35.68,
  lon: 139.76,
};
const googleStation: Place = {
  id: "google:ChIJ123",
  name: "東京駅",
  address: "東京都千代田区丸の内１丁目",
  label: "東京駅, 東京都千代田区丸の内１丁目",
  lat: null,
  lon: null,
};

function service(places: Place[], attribution: string): PlaceSearchService {
  return {
    search: vi.fn(async () => ({
      enabled: true as const,
      places,
      attribution,
    })),
  };
}

function app(embed: Parameters<typeof placeRoutes>[0]["embed"]) {
  const photon = service([station], "© OpenStreetMap contributors");
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set("user", { id: "u", email: "u@example.com", name: "u" });
    await next();
  });
  app.route(
    "/places",
    placeRoutes({
      places: photon,
      geocoder: photon,
      tiles: createMapTiles(loadMapTileConfig({})),
      embed,
    }),
  );
  return { app, photon };
}

const geocode = async (target: Hono<AppEnv>, q: string) => {
  const response = await target.request(
    `/places/geocode?q=${encodeURIComponent(q)}&lang=ja`,
  );
  expect(response.status).toBe(200);
  return (await response.json()) as Record<string, unknown>;
};

describe("予定の地図の位置", () => {
  it("埋め込みのキーが無ければ、OpenStreetMap の地図の位置とタイルを返す", async () => {
    const { app: target } = app(null);
    expect(await geocode(target, "東京駅")).toMatchObject({
      place: { lat: 35.68 },
      tiles: { attribution: "© OpenStreetMap contributors" },
      embed: null,
    });
  });

  it("埋め込みのキーだけなら、Photon で地図にできると分かった場所を Google マップに出す", async () => {
    const { app: target } = app({ apiKey: "embed-key", googlePlaces: null });
    expect(await geocode(target, "東京駅")).toMatchObject({
      place: null,
      tiles: null,
      embed: { url: embedUrl("embed-key", "東京駅", "ja") },
    });
    expect(await geocode(target, "本社 会議室A")).toMatchObject({
      embed: null,
    });
  });

  it("Google Places もあれば、その place_id で出し、同じ場所は問い合わせ直さない", async () => {
    const google = service([googleStation], "Google Maps");
    const { app: target, photon } = app({
      apiKey: "embed-key",
      googlePlaces: google,
    });
    const body = await geocode(target, "東京駅");
    expect(body.embed).toEqual({
      url: embedUrl("embed-key", "place_id:ChIJ123", "ja"),
    });
    await geocode(target, "東京駅");
    expect(google.search).toHaveBeenCalledTimes(1);
    expect(photon.search).not.toHaveBeenCalled();
  });

  it("埋め込みの URL にキーと場所と言語を入れる", () => {
    const url = new URL(embedUrl("k", "渋谷駅 ハチ公口", "ja"));
    expect(url.origin + url.pathname).toBe(
      "https://www.google.com/maps/embed/v1/place",
    );
    expect(url.searchParams.get("q")).toBe("渋谷駅 ハチ公口");
    expect(url.searchParams.get("language")).toBe("ja");
    expect(
      new URL(embedUrl("k", "x", "ja-JP")).searchParams.get("language"),
    ).toBe("ja");
    expect(
      new URL(embedUrl("k", "x", "zh-TW")).searchParams.get("language"),
    ).toBe("zh-TW");
  });
});
