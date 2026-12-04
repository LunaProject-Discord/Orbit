import { describe, expect, it, vi } from "vitest";
import {
  createGooglePlaces,
  loadGooglePlacesConfig,
  toGooglePlace,
} from "./google-places.js";

const suggestions = {
  suggestions: [
    {
      placePrediction: {
        placeId: "ChIJC3Cf2PuLGGAROO00ukl8JwA",
        text: { text: "東京駅、日本、東京都千代田区丸の内１丁目" },
        structuredFormat: {
          mainText: { text: "東京駅" },
          secondaryText: { text: "日本、東京都千代田区丸の内１丁目" },
        },
      },
    },
    { queryPrediction: { text: { text: "東京駅 ランチ" } } },
  ],
};

function google(body: unknown = suggestions, status = 200) {
  return vi.fn(
    async (_url: URL | RequestInfo, _init?: RequestInit) =>
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

describe("Google Places の候補", () => {
  it("API キーがあるときだけ使い、1 か月の上限は既定で無料枠より少なくする", () => {
    expect(loadGooglePlacesConfig({})).toBeNull();
    expect(loadGooglePlacesConfig({ GOOGLE_PLACES_API_KEY: " " })).toBeNull();
    expect(loadGooglePlacesConfig({ GOOGLE_PLACES_API_KEY: "k" })).toEqual({
      apiKey: "k",
      monthlyLimit: 9000,
    });
    expect(
      loadGooglePlacesConfig({
        GOOGLE_PLACES_API_KEY: "k",
        GOOGLE_PLACES_MONTHLY_LIMIT: "0",
      })?.monthlyLimit,
    ).toBe(0);
  });

  it("名前と住所に分け、住所の先頭の国名は外す。検索語だけの候補は除く", () => {
    expect(toGooglePlace(suggestions.suggestions[0] ?? {})).toEqual({
      id: "google:ChIJC3Cf2PuLGGAROO00ukl8JwA",
      name: "東京駅",
      address: "東京都千代田区丸の内１丁目",
      label: "東京駅, 東京都千代田区丸の内１丁目",
      lat: null,
      lon: null,
    });
    expect(toGooglePlace({})).toBeNull();
  });

  it("キーはヘッダーで送り、言語と地域を付けて問い合わせる。結果は覚えさせない", async () => {
    const fetch = google();
    const search = createGooglePlaces(
      { apiKey: "secret", monthlyLimit: 0 },
      { fetch },
    );
    const result = await search.search("u", "東京駅", {
      lang: "ja",
      timeZone: "Asia/Tokyo",
    });
    expect(result).toMatchObject({
      enabled: true,
      provider: "google",
      cacheable: false,
      attribution: "Google Maps",
    });
    expect("places" in result && result.places).toHaveLength(1);
    const [url, init] = fetch.mock.calls[0] ?? [];
    expect(String(url)).toBe(
      "https://places.googleapis.com/v1/places:autocomplete",
    );
    expect(String(url)).not.toContain("secret");
    const headers = new Headers(init?.headers);
    expect(headers.get("X-Goog-Api-Key")).toBe("secret");
    expect(JSON.parse(String(init?.body))).toEqual({
      input: "東京駅",
      languageCode: "ja",
      locationBias: {
        circle: {
          center: { latitude: 35.68, longitude: 139.76 },
          radius: 50000,
        },
      },
    });
    // 同じ語でも、もう一度問い合わせる (Google の内容は保存しない)。
    await search.search("u", "東京駅");
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("1 か月の上限と利用者ごとの 1 分の上限で止め、月が変われば戻す", async () => {
    let time = Date.UTC(2026, 11, 31, 12);
    const search = createGooglePlaces(
      { apiKey: "k", monthlyLimit: 2 },
      { fetch: google(), now: () => time },
    );
    expect(await search.search("u", "a")).toHaveProperty("places");
    expect(await search.search("v", "b")).toHaveProperty("places");
    expect(await search.search("w", "c")).toEqual({
      enabled: true,
      error: "rate_limited",
    });
    time = Date.UTC(2027, 0, 1, 12);
    expect(await search.search("w", "c")).toHaveProperty("places");
  });

  it("Google が断ったときは、その旨を返す", async () => {
    const denied = createGooglePlaces(
      { apiKey: "k", monthlyLimit: 0 },
      { fetch: google({ error: { status: "PERMISSION_DENIED" } }, 403) },
    );
    expect(await denied.search("u", "東京")).toEqual({
      enabled: true,
      error: "unavailable",
    });
  });
});
