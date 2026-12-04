import { describe, expect, it, vi } from "vitest";
import {
  createPlaceSearch,
  formatAddress,
  kanjiToNumber,
  loadPlaceSearchConfig,
  matchAddress,
  matchLocation,
  normalizeJapaneseAddress,
  toPlace,
  townLevelQuery,
} from "./place-search.js";

const tokyoStation = {
  type: "Feature",
  geometry: { type: "Point", coordinates: [139.7671, 35.6812] },
  properties: {
    osm_type: "N",
    osm_id: 123,
    name: "東京駅",
    countrycode: "JP",
    country: "日本",
    postcode: "100-0005",
    state: "東京都",
    city: "千代田区",
    locality: "丸の内一丁目",
  },
};

const london = {
  geometry: { coordinates: [-0.1246, 51.5007] },
  properties: {
    osm_type: "W",
    osm_id: 9,
    name: "Big Ben",
    countrycode: "GB",
    country: "United Kingdom",
    street: "Bridge Street",
    city: "London",
    state: "England",
    postcode: "SW1A 0AA",
  },
};

function photon(features: unknown[], status = 200) {
  return vi.fn(
    async (_url: URL | RequestInfo, _init?: RequestInit) =>
      new Response(JSON.stringify({ type: "FeatureCollection", features }), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
  );
}

describe("住所の書き方", () => {
  it("日本は大きい順に区切らず並べ、郵便番号を前に付ける", () => {
    expect(formatAddress(tokyoStation.properties, "東京駅")).toBe(
      "〒100-0005 東京都千代田区丸の内一丁目",
    );
    expect(toPlace(tokyoStation)).toEqual({
      id: "N123",
      name: "東京駅",
      address: "〒100-0005 東京都千代田区丸の内一丁目",
      label: "東京駅, 〒100-0005 東京都千代田区丸の内一丁目",
      lat: 35.6812,
      lon: 139.7671,
    });
  });

  it("日本以外は小さい順にカンマで区切る", () => {
    expect(toPlace(london)?.label).toBe(
      "Big Ben, Bridge Street, London, England SW1A 0AA, United Kingdom",
    );
  });

  it("名前と同じ部分は住所に重ねない。座標が無ければ除く", () => {
    expect(
      formatAddress(
        { countrycode: "JP", state: "東京都", city: "東京都" },
        null,
      ),
    ).toBe("東京都");
    expect(
      toPlace({ properties: { name: "x", countrycode: "JP" } }),
    ).toBeNull();
  });
});

describe("施設・住所の検索", () => {
  const config = loadPlaceSearchConfig({});

  it("PLACE_SEARCH=off で止められ、PHOTON_URL で向け先を変えられる", async () => {
    expect(loadPlaceSearchConfig({ PLACE_SEARCH: "off" }).enabled).toBe(false);
    expect(
      loadPlaceSearchConfig({ PHOTON_URL: "https://photon.example.com/" })
        .baseUrl,
    ).toBe("https://photon.example.com");
    const fetch = photon([]);
    const search = createPlaceSearch(
      loadPlaceSearchConfig({ PLACE_SEARCH: "off" }),
      { fetch },
    );
    expect(await search.search("u", "東京")).toEqual({ enabled: false });
    expect(fetch).not.toHaveBeenCalled();
  });

  it("タイムゾーンの地域を優先して問い合わせ、結果と出典を返す", async () => {
    const fetch = photon([tokyoStation, tokyoStation, london]);
    const search = createPlaceSearch(config, { fetch });
    const result = await search.search("u", "東京駅", {
      lang: "ja",
      timeZone: "Asia/Tokyo",
    });
    expect(result).toMatchObject({
      enabled: true,
      attribution: "© OpenStreetMap contributors",
    });
    // 同じ場所は 1 つにまとめる。
    expect("places" in result && result.places.map((p) => p.id)).toEqual([
      "N123",
      "W9",
    ]);
    const url = new URL(String(fetch.mock.calls[0]?.[0]));
    expect(url.origin + url.pathname).toBe("https://photon.komoot.io/api/");
    expect(url.searchParams.get("q")).toBe("東京駅");
    expect(url.searchParams.get("lat")).toBe("35.68");
    expect(url.searchParams.get("lon")).toBe("139.76");
    // 日本語は Photon が訳せないので、lang を付けずにその土地の名前で受け取る。
    expect(url.searchParams.has("lang")).toBe(false);
    const headers = new Headers(fetch.mock.calls[0]?.[1]?.headers);
    expect(headers.get("User-Agent")).toContain("orbit");
  });

  it("同じ語は問い合わせ直さない (全角・半角や大文字・小文字の違いも同じ語)", async () => {
    const fetch = photon([london]);
    const search = createPlaceSearch(config, { fetch });
    await search.search("u", "Big Ben", { lang: "en" });
    await search.search("other", "ｂｉｇ  ben", { lang: "en" });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(
      new URL(String(fetch.mock.calls[0]?.[0])).searchParams.get("lang"),
    ).toBe("en");
  });

  it("利用者ごとに 1 分あたりの回数を絞る", async () => {
    let time = 0;
    const fetch = photon([]);
    const search = createPlaceSearch(config, { fetch, now: () => time });
    for (let i = 0; i < 30; i++) {
      expect(await search.search("u", `語${i}`)).toMatchObject({ places: [] });
    }
    expect(await search.search("u", "語x")).toEqual({
      enabled: true,
      error: "rate_limited",
    });
    // 他の利用者は数えない。
    expect(await search.search("v", "語x")).toMatchObject({ places: [] });
    time += 60_000;
    expect(await search.search("u", "語y")).toMatchObject({ places: [] });
  });

  it("相手が応答しない・制限されたときは、その旨を返す", async () => {
    const failing = createPlaceSearch(config, {
      fetch: vi.fn(async () => {
        throw new Error("network");
      }),
    });
    expect(await failing.search("u", "東京")).toEqual({
      enabled: true,
      error: "unavailable",
    });
    const limited = createPlaceSearch(config, { fetch: photon([], 429) });
    expect(await limited.search("u", "東京")).toEqual({
      enabled: true,
      error: "rate_limited",
    });
  });
});

describe("場所の文字を地図の位置にする", () => {
  const station = toPlace(tokyoStation);
  const hq = {
    id: "N1",
    name: "本社",
    address: "〒100-0001 東京都千代田区",
    label: "本社, 〒100-0001 東京都千代田区",
    lat: 1,
    lon: 2,
  };
  const street = {
    id: "W2",
    name: null,
    address: "〒150-0041 東京都渋谷区神南一丁目",
    label: "〒150-0041 東京都渋谷区神南一丁目",
    lat: 3,
    lon: 4,
  };
  if (!station) throw new Error("toPlace");

  it("候補から選んだ文字・名前と同じ・名前で始まる場所は、その位置にする", () => {
    expect(matchLocation(station.label, [station])).toBe(station);
    expect(matchLocation("東京駅", [station])).toBe(station);
    expect(matchLocation("東京駅 八重洲口", [station])).toBe(station);
    expect(matchLocation("東京都渋谷区神南1丁目", [street])).toBe(street);
    expect(matchLocation("東京都渋谷区神南一丁目", [street])).toBe(street);
  });

  it("社内の呼び名など、言い切れない場所は地図にしない", () => {
    expect(matchLocation("本社 会議室A", [hq])).toBeNull();
    expect(matchLocation("さくら歯科", [station])).toBeNull();
    expect(matchLocation("", [station])).toBeNull();
  });
});

describe("手入力の住所", () => {
  const town = {
    id: "W3",
    name: null,
    address: "〒150-0041 東京都渋谷区神南一丁目",
    label: "〒150-0041 東京都渋谷区神南一丁目",
    lat: 1,
    lon: 2,
  };

  it("漢数字・丁目・番・号・郵便番号の書き方をそろえる", () => {
    expect(kanjiToNumber("二十三")).toBe(23);
    expect(kanjiToNumber("一〇三")).toBe(103);
    expect(
      normalizeJapaneseAddress("〒150-0041 東京都渋谷区神南一丁目2番3号"),
    ).toEqual({
      postcode: "1500041",
      body: "東京都渋谷区神南1-2-3",
    });
    expect(normalizeJapaneseAddress("東京都渋谷区神南１－２－３").body).toBe(
      "東京都渋谷区神南1-2-3",
    );
    expect(normalizeJapaneseAddress("神南1ー2の3 ABCビル").body).toBe(
      "神南1-2-3abcビル",
    );
    // 地名の中の漢数字は変えない。
    expect(normalizeJapaneseAddress("千代田区九段南一丁目").body).toBe(
      "千代田区九段南1",
    );
  });

  it("番地まで入れた住所は、丁目までの地図データと前から合えば同じ場所にする", () => {
    for (const input of [
      "東京都渋谷区神南1-2-3",
      "渋谷区神南一丁目2番3号",
      "〒150-0041 東京都渋谷区神南1丁目2-3 ABCビル 5F",
      "150-0041",
      "東京都渋谷区神南",
    ]) {
      expect(matchAddress(input, town), input).toBe(true);
    }
  });

  it("違う丁目・違う郵便番号・市区町村までの住所・住所でない文字は同じ場所にしない", () => {
    for (const input of [
      "東京都渋谷区神南12-3",
      "〒150-0042 東京都渋谷区神南1-2-3",
      "東京都渋谷区",
      "本社 会議室A",
      "神南1-2-3",
    ]) {
      expect(matchAddress(input, town), input).toBe(false);
    }
  });

  it("番地を外して丁目までで探し直す語を作る", () => {
    expect(townLevelQuery("東京都渋谷区神南1-2-3")).toBe(
      "東京都渋谷区神南1丁目",
    );
    expect(townLevelQuery("渋谷区神南一丁目2番3号 ABCビル")).toBe(
      "渋谷区神南1丁目",
    );
    expect(townLevelQuery("東京都渋谷区神南1丁目")).toBeNull();
    expect(townLevelQuery("本社 会議室A")).toBeNull();
  });
});
