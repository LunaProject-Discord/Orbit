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

function app(
  embed: Parameters<typeof placeRoutes>[0]["embed"],
  photon = service([station], "© OpenStreetMap contributors"),
) {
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

describe("候補から選んだ場所", () => {
  const pick = async (target: Hono<AppEnv>, location: string, place: object) =>
    target.request("/places/picks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ location, place }),
    });

  it("Google の場所は place_id で、名前が合わなくても Google マップに出す", async () => {
    // 地図の判定で Google が返す名前が、候補の名前と違う場合。
    const google = service(
      [{ ...googleStation, id: "google:Other", name: "Tokyo Station" }],
      "Google Maps",
    );
    const { app: target } = app({ apiKey: "k", googlePlaces: google });
    const label = "東京駅 丸の内駅舎, 東京都千代田区丸の内１丁目";
    expect(
      (await pick(target, label, { id: "google:ChIJabcdefghij" })).status,
    ).toBe(204);
    expect((await geocode(target, label)).embed).toEqual({
      url: embedUrl("k", "place_id:ChIJabcdefghij", "ja"),
    });
    // 後ろに書き足しても同じ場所。
    expect((await geocode(target, `${label} 2F`)).embed).toEqual({
      url: embedUrl("k", "place_id:ChIJabcdefghij", "ja"),
    });
    expect(google.search).not.toHaveBeenCalled();
  });

  it("OpenStreetMap の場所は緯度・経度で、照らし合わせずに地図に出す", async () => {
    const photon = service([], "© OpenStreetMap contributors");
    const { app: target } = app(null, photon);
    await pick(target, "渋谷ヒカリエ, 東京都渋谷区渋谷二丁目21-1", {
      id: "N9",
      lat: 35.659,
      lon: 139.7036,
    });
    expect(
      await geocode(target, "渋谷ヒカリエ, 東京都渋谷区渋谷二丁目21-1"),
    ).toMatchObject({ place: { lat: 35.659, lon: 139.7036 } });
    expect(photon.search).not.toHaveBeenCalled();
    // 別の文字 (「渋谷ヒカリエ前」) には使わない。
    expect((await geocode(target, "渋谷ヒカリエ前")).place).toBeNull();
  });

  it("番地まで入れた住所で見つからなければ、丁目までで探し直す", async () => {
    const town: Place = {
      id: "W3",
      name: null,
      address: "〒150-0041 東京都渋谷区神南一丁目",
      label: "〒150-0041 東京都渋谷区神南一丁目",
      lat: 35.66,
      lon: 139.7,
    };
    const photon: PlaceSearchService = {
      search: vi.fn(async (_user: string, query: string) => ({
        enabled: true as const,
        places: query.endsWith("1丁目") ? [town] : [],
        attribution: "© OpenStreetMap contributors",
      })),
    };
    const { app: target } = app(null, photon);
    expect(await geocode(target, "東京都渋谷区神南1-2-3")).toMatchObject({
      place: { lat: 35.66 },
    });
    expect(photon.search).toHaveBeenCalledTimes(2);
  });

  it("place_id や位置の無い場所は断る", async () => {
    const { app: target } = app(null);
    expect((await pick(target, "x", { id: "google:bad id" })).status).toBe(400);
    expect((await pick(target, "x", { id: "N1" })).status).toBe(400);
  });
});
