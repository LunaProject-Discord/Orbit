/**
 * 予定の「場所」の候補にする、施設・住所の検索。
 *
 * OpenStreetMap のデータを使う Photon (https://github.com/komoot/photon) に問い合わせる。
 * API キーも契約も要らない。既定は komoot が公開しているサーバー (photon.komoot.io) で、
 * 「回数がほどほどなら使ってよい。使いすぎると制限・禁止する。動き続ける保証はない」という条件なので、
 * 次のようにして回数を抑える。
 * - 端末から直接ではなく、このサーバーを通して問い合わせる (端末の IP アドレスは相手に渡らない)。
 * - 同じ語は 1 日覚えておき、問い合わせ直さない。
 * - 利用者ごとに 1 分あたりの回数を絞る。
 * 自分で Photon を動かすときは PHOTON_URL で向け先を変えられる。PLACE_SEARCH=off で止められる。
 * 結果には OpenStreetMap の出典の表示が要る (ODbL)。画面に必ず出す。
 */

export type Place = {
  /** 結果ごとに変わらない値 (OSM の種類と ID)。 */
  id: string;
  /** 施設などの名前。住所だけの結果では null。 */
  name: string | null;
  /** 住所 (名前を除く)。分からなければ空文字。 */
  address: string;
  /** 候補を選んだときに「場所」に入れる文字列。 */
  label: string;
  /** 緯度・経度。Google Places の候補には無い (地図の位置は geocode で別に求める)。 */
  lat: number | null;
  lon: number | null;
};

export type PlaceSearchResult =
  | { enabled: false }
  | {
      enabled: true;
      places: Place[];
      /** 画面に出す出典。 */
      attribution: string;
      /** 候補を出した地図サービス。画面の出典の出し方を変える。 */
      provider?: "osm" | "google";
      /**
       * 端末が結果を覚えておいてよいか。Google Places は利用規約で内容の保存が制限されるので false。
       */
      cacheable?: boolean;
    }
  | { enabled: true; error: "rate_limited" | "unavailable" };

export type PlaceSearchOptions = {
  /** 結果の言語 (ja、en など)。Photon が対応していない言語なら、その土地の名前で返る。 */
  lang?: string;
  /** 利用者のタイムゾーン。おおよその地域を決めて、近い結果を前に出すのに使う。 */
  timeZone?: string;
};

export type PlaceSearchService = {
  search(
    userId: string,
    query: string,
    options?: PlaceSearchOptions,
  ): Promise<PlaceSearchResult>;
};

export type PlaceSearchConfig = {
  enabled: boolean;
  /** Photon の URL (末尾の / は無し)。 */
  baseUrl: string;
};

const DEFAULT_PHOTON_URL = "https://photon.komoot.io";
export const OSM_ATTRIBUTION = "© OpenStreetMap contributors";

/** 返す件数。 */
const RESULT_LIMIT = 6;
/** 同じ語を覚えておく時間と件数。 */
const CACHE_TTL_MS = 24 * 60 * 60_000;
const CACHE_MAX = 2000;
/** 利用者ごとの、1 分あたりの問い合わせの上限 (覚えている語は数えない)。 */
const USER_LIMIT_PER_MINUTE = 30;
/** 相手の応答を待つ時間。 */
const TIMEOUT_MS = 5000;

/** Photon の public サーバーが名前を訳して返せる言語。それ以外はその土地の名前 (default)。 */
const PHOTON_LANGUAGES = new Set(["en", "de", "fr"]);

/**
 * タイムゾーンからの、おおよその中心 (緯度・経度)。近い結果を前に出すためだけに使う。
 * 位置情報の許可を求めずに済むよう、端末の現在地は使わない。
 */
export const TIME_ZONE_CENTERS: Record<string, [number, number]> = {
  "Asia/Tokyo": [35.68, 139.76],
  "Asia/Seoul": [37.57, 126.98],
  "Asia/Shanghai": [31.23, 121.47],
  "Asia/Taipei": [25.03, 121.57],
  "Asia/Hong_Kong": [22.32, 114.17],
  "Asia/Singapore": [1.35, 103.82],
  "Europe/London": [51.51, -0.13],
  "Europe/Paris": [48.86, 2.35],
  "Europe/Berlin": [52.52, 13.4],
  "America/New_York": [40.71, -74.01],
  "America/Chicago": [41.88, -87.63],
  "America/Denver": [39.74, -104.99],
  "America/Los_Angeles": [34.05, -118.24],
  "Australia/Sydney": [-33.87, 151.21],
};

export function loadPlaceSearchConfig(
  env: Record<string, string | undefined>,
): PlaceSearchConfig {
  const mode = env.PLACE_SEARCH?.trim().toLowerCase();
  const baseUrl = (env.PHOTON_URL?.trim() || DEFAULT_PHOTON_URL).replace(
    /\/+$/,
    "",
  );
  return { enabled: mode !== "off" && mode !== "false", baseUrl };
}

type PhotonFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: Record<string, unknown>;
};

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

/** 同じ値が続くものと、名前と同じものを除いて並べる。 */
function uniqueParts(parts: (string | null)[], name: string | null): string[] {
  const result: string[] = [];
  for (const part of parts) {
    if (!part || part === name || result.includes(part)) continue;
    result.push(part);
  }
  return result;
}

/**
 * Photon の結果 1 件の住所。日本は「〒100-0005 東京都千代田区丸の内1丁目」のように大きい順に
 * 区切らず並べ、それ以外は「番地 通り, 地区, 市, 州 郵便番号, 国」の順に並べる。
 */
export function formatAddress(
  properties: Record<string, unknown>,
  name: string | null,
): string {
  const country = text(properties.countrycode)?.toUpperCase();
  const street = text(properties.street);
  const housenumber = text(properties.housenumber);
  const postcode = text(properties.postcode);
  if (country === "JP") {
    const body = uniqueParts(
      [
        text(properties.state),
        text(properties.county),
        text(properties.city),
        text(properties.district),
        text(properties.locality),
        street,
        housenumber,
      ],
      name,
    ).join("");
    return [postcode ? `〒${postcode}` : null, body || null]
      .filter(Boolean)
      .join(" ");
  }
  const line1 = street
    ? housenumber
      ? `${housenumber} ${street}`
      : street
    : null;
  const region = [text(properties.state), postcode].filter(Boolean).join(" ");
  return uniqueParts(
    [
      line1,
      text(properties.locality) ?? text(properties.district),
      text(properties.city),
      region || null,
      text(properties.country),
    ],
    name,
  ).join(", ");
}

/** Photon の結果を Place にする。座標の無いものは除く。 */
export function toPlace(feature: PhotonFeature): Place | null {
  const properties = feature.properties ?? {};
  const coordinates = feature.geometry?.coordinates;
  if (!coordinates || coordinates.length < 2) return null;
  const [lon, lat] = coordinates;
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  const name = text(properties.name);
  const address = formatAddress(properties, name);
  const label = name ? (address ? `${name}, ${address}` : name) : address;
  if (!label) return null;
  const osmType = text(properties.osm_type) ?? "";
  const osmId =
    typeof properties.osm_id === "number" ||
    typeof properties.osm_id === "string"
      ? String(properties.osm_id)
      : `${lat},${lon}`;
  return { id: `${osmType}${osmId}`, name, address, label, lat, lon };
}

/** 照らし合わせ用に、大文字・小文字と全角・半角、空白の違いをなくす。 */
function cacheKey(query: string, lang: string, timeZone: string): string {
  return `${lang}\n${timeZone}\n${query.normalize("NFKC").toLowerCase().replace(/\s+/g, " ")}`;
}

export function createPlaceSearch(
  config: PlaceSearchConfig,
  {
    fetch: fetchImpl = fetch,
    now = Date.now,
  }: { fetch?: typeof fetch; now?: () => number } = {},
): PlaceSearchService {
  const cache = new Map<string, { at: number; places: Place[] }>();
  const usage = new Map<string, number[]>();

  function remember(key: string, places: Place[]) {
    cache.delete(key);
    cache.set(key, { at: now(), places });
    // 古いもの (先に入れたもの) から捨てる。
    while (cache.size > CACHE_MAX) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  /** 利用者の 1 分あたりの回数を数え、上限を超えていれば false。 */
  function allow(userId: string): boolean {
    const current = now();
    const recent = (usage.get(userId) ?? []).filter(
      (at) => current - at < 60_000,
    );
    if (recent.length >= USER_LIMIT_PER_MINUTE) {
      usage.set(userId, recent);
      return false;
    }
    recent.push(current);
    usage.set(userId, recent);
    // 使っていない利用者の記録を残し続けない。
    if (usage.size > 1000) {
      for (const [id, times] of usage) {
        if (times.every((at) => current - at >= 60_000)) usage.delete(id);
      }
    }
    return true;
  }

  return {
    async search(userId, rawQuery, options = {}) {
      if (!config.enabled) return { enabled: false };
      const query = rawQuery.trim();
      const lang = (options.lang ?? "").toLowerCase().split("-")[0] ?? "";
      const timeZone = options.timeZone ?? "";
      if (!query) {
        return {
          enabled: true,
          places: [],
          attribution: OSM_ATTRIBUTION,
          provider: "osm" as const,
          cacheable: true,
        };
      }
      const key = cacheKey(query, lang, timeZone);
      const cached = cache.get(key);
      if (cached && now() - cached.at < CACHE_TTL_MS) {
        return {
          enabled: true,
          places: cached.places,
          attribution: OSM_ATTRIBUTION,
          provider: "osm" as const,
          cacheable: true,
        };
      }
      if (!allow(userId)) return { enabled: true, error: "rate_limited" };

      const url = new URL(`${config.baseUrl}/api/`);
      url.searchParams.set("q", query);
      url.searchParams.set("limit", String(RESULT_LIMIT));
      if (PHOTON_LANGUAGES.has(lang)) url.searchParams.set("lang", lang);
      const center = TIME_ZONE_CENTERS[timeZone];
      if (center) {
        url.searchParams.set("lat", String(center[0]));
        url.searchParams.set("lon", String(center[1]));
        // 国くらいの広さで近いものを前に出す (遠くの結果も消さない)。
        url.searchParams.set("zoom", "6");
        url.searchParams.set("location_bias_scale", "0.3");
      }
      try {
        const response = await fetchImpl(url, {
          headers: {
            Accept: "application/json",
            "User-Agent": "orbit-server (place suggestions for calendar)",
          },
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status === 429) {
          return { enabled: true, error: "rate_limited" };
        }
        if (!response.ok) return { enabled: true, error: "unavailable" };
        const body = (await response.json()) as { features?: PhotonFeature[] };
        const seen = new Set<string>();
        const places: Place[] = [];
        for (const feature of body.features ?? []) {
          const place = toPlace(feature);
          if (!place || seen.has(place.label)) continue;
          seen.add(place.label);
          places.push(place);
        }
        remember(key, places);
        return {
          enabled: true,
          places,
          attribution: OSM_ATTRIBUTION,
          provider: "osm" as const,
          cacheable: true,
        };
      } catch {
        return { enabled: true, error: "unavailable" };
      }
    },
  };
}

/** 照らし合わせ用に、大文字・小文字と全角・半角の違い、空白と区切りの記号をなくす。 */
function compact(text: string): string {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s,、。・()（）〒-]+/g, "");
}

/**
 * 予定の「場所」の文字が、検索結果のどれを指しているか。どれとも言い切れなければ null。
 * 「本社 会議室A」のような社内の呼び名で、たまたま同じ名前の別の施設の地図を出さないよう、
 * 次のどれかに当てはまるものだけを選ぶ。
 * - 候補から選んだ文字そのまま (名前と住所) か、それを含む・それに含まれる
 * - 名前と同じ
 * - 名前 (3 文字以上) で始まる (「渋谷ヒカリエ 6F」など)
 * - 住所だけの結果で、住所と先頭が同じ (住所を入れた場合)
 */
export function matchLocation(
  location: string,
  places: readonly Place[],
): Place | null {
  const text = compact(location);
  if (!text) return null;
  for (const place of places) {
    const label = compact(place.label);
    const name = place.name ? compact(place.name) : "";
    const address = compact(place.address);
    if (
      label &&
      (label === text || (label.includes(text) && text.length >= 4))
    ) {
      return place;
    }
    if (label && text.includes(label)) return place;
    if (name && name === text) return place;
    if (matchAddress(location, place)) return place;
    if (name && Array.from(name).length >= 3 && text.startsWith(name)) {
      return place;
    }
    if (
      !name &&
      address &&
      Array.from(text).length >= 6 &&
      (address.startsWith(text) || text.startsWith(address))
    ) {
      return place;
    }
  }
  return null;
}

const KANJI_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const KANJI_UNITS: Record<string, number> = { 十: 10, 百: 100, 千: 1000 };

/** 漢数字 (「二十三」「一〇三」など) を数にする。読めなければ null。 */
export function kanjiToNumber(text: string): number | null {
  if (!text) return null;
  // 「一〇三」のように位取りの字が無いものは、そのまま並べる。
  if (!/[十百千]/.test(text)) {
    let value = 0;
    for (const char of text) {
      const digit = KANJI_DIGITS[char];
      if (digit === undefined) return null;
      value = value * 10 + digit;
    }
    return value;
  }
  let total = 0;
  let current = 0;
  for (const char of text) {
    const digit = KANJI_DIGITS[char];
    const unit = KANJI_UNITS[char];
    if (digit !== undefined) current = digit;
    else if (unit !== undefined) {
      total += (current || 1) * unit;
      current = 0;
    } else return null;
  }
  return total + current;
}

export type NormalizedAddress = {
  /** 郵便番号 (数字 7 桁)。無ければ null。 */
  postcode: string | null;
  /**
   * 住所の本体。空白と区切りの記号を除き、丁目・番地・番・号と「の」を「-」にそろえ、漢数字を算用数字にする
   * (「東京都渋谷区神南一丁目2番3号」も「東京都渋谷区神南1-2-3」も「東京都渋谷区神南1-2-3」)。
   */
  body: string;
};

/** 日本の住所の書き方の違いをそろえる。 */
export function normalizeJapaneseAddress(text: string): NormalizedAddress {
  let value = text
    .normalize("NFKC")
    .toLowerCase()
    // いろいろな横棒を「-」にする。数字の間の長音記号 (「1ー2」) も。
    .replace(/[‐‑‒–—―−ｰ]/g, "-")
    .replace(/(\d)\s*ー\s*(?=\d)/g, "$1-");
  let postcode: string | null = null;
  value = value.replace(/〒?\s*(\d{3})-?(\d{4})(?!\d)/, (_match, a, b) => {
    postcode = `${a}${b}`;
    return " ";
  });
  value = value
    .replace(/^\s*日本[、,\s]*/, "")
    .replace(/[\s,、。・()（）〒]+/g, "")
    // 丁目・番地・番・号の前の漢数字を算用数字にする (地名の中の漢数字「九段」「三田」などは変えない)。
    .replace(/([〇零一二三四五六七八九十百千]+)(?=丁目|番地|番|号)/g, (match) =>
      String(kanjiToNumber(match) ?? match),
    )
    .replace(/(\d+)丁目/g, "$1-")
    .replace(/(\d+)番地?/g, "$1-")
    .replace(/(\d+)号/g, "$1")
    .replace(/(\d)の(?=\d)/g, "$1-")
    .replace(/-+/g, "-")
    .replace(/-(?=\D|$)/g, (match, offset: number, whole: string) =>
      // 番号の後ろに建物名などが続くときの「-」は区切りとして残さない。
      /\d/.test(whole[offset + 1] ?? "") ? match : "",
    );
  return { postcode, body: value };
}

const PREFECTURE = /^(東京都|北海道|(?:京都|大阪)府|[^\d-]{2,3}県)/;
const MUNICIPALITY = /[市区町村郡]/;

/** 日本の住所らしいか (都道府県か市区町村の後に番号が続く)。社内の呼び名などを住所として扱わないため。 */
function looksLikeAddress(body: string): boolean {
  return (
    (PREFECTURE.test(body) &&
      MUNICIPALITY.test(body.replace(PREFECTURE, ""))) ||
    /[市区町村郡].*\d/.test(body)
  );
}

/**
 * 手入力の住所が、検索結果の住所を指しているか。
 * - 郵便番号が両方にあって違えば、別の場所。入力が郵便番号だけなら、郵便番号が同じなら同じ場所。
 * - 入力が結果の住所で始まる (番地まで入れた住所と、丁目までの地図データ)。続く字が数字なら別の場所
 *   (「神南1」と「神南12-3」)。
 * - 結果の住所が入力で始まる (入力のほうが大まか)。6 文字以上のときだけ。
 * 入力に都道府県が無ければ、結果からも外して比べる。結果の住所は市区町村より細かい必要がある。
 */
export function matchAddress(location: string, place: Place): boolean {
  const input = normalizeJapaneseAddress(location);
  const result = normalizeJapaneseAddress(place.address || place.label);
  if (input.postcode && result.postcode && input.postcode !== result.postcode) {
    return false;
  }
  if (!input.body)
    return !!input.postcode && input.postcode === result.postcode;
  if (!looksLikeAddress(input.body)) return false;
  let body = result.body;
  if (!PREFECTURE.test(input.body)) body = body.replace(PREFECTURE, "");
  // 市区町村まででは大まかすぎる (区の真ん中に印を立てても場所を表さない)。
  const lastMunicipality = Math.max(
    ...["市", "区", "町", "村", "郡"].map((char) => body.lastIndexOf(char)),
  );
  if (lastMunicipality < 0 || lastMunicipality === body.length - 1)
    return false;
  // 入力も市区町村まででは、どこを指しているか決まらない。
  const inputBody = PREFECTURE.test(input.body)
    ? input.body.replace(PREFECTURE, "")
    : input.body;
  if (!/[市区町村郡].+/.test(inputBody)) return false;
  if (input.body.startsWith(body)) {
    return !/\d/.test(input.body[body.length] ?? "") || !/\d$/.test(body);
  }
  return Array.from(input.body).length >= 6 && body.startsWith(input.body);
}

/**
 * 住所の番地を外し、丁目まで (無ければ町名まで) にした検索語。地図データに番地まで無いことが多いので、
 * 番地まで入れた住所で見つからなければ、これで探し直す。住所らしくなければ null。
 */
export function townLevelQuery(location: string): string | null {
  const { body } = normalizeJapaneseAddress(location);
  if (!looksLikeAddress(body)) return null;
  const match = body.match(/^(.*?[^\d-])(\d+)(?:-\d.*)?$/);
  if (!match) return null;
  const [, town, chome] = match;
  if (!town || !chome || !MUNICIPALITY.test(town)) return null;
  const query = `${town}${chome}丁目`;
  return query === location.trim() ? null : query;
}
