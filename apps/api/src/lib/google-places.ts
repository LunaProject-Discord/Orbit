/**
 * 予定の「場所」の候補を Google Places (Places API (New) の Autocomplete) で探す。
 * サーバーの環境変数 GOOGLE_PLACES_API_KEY があるときだけ使い、無ければ Photon (OpenStreetMap) のまま。
 *
 * - API キーはこのサーバーだけが持ち、端末には渡さない (端末はこのサーバーに問い合わせる)。
 * - 料金: Autocomplete の要求ごとに課金され、毎月の無料枠がある (docs/google-places.md)。
 *   使いすぎないよう、利用者ごとに 1 分あたりの回数と、サーバー全体の 1 か月の回数を絞る
 *   (1 か月の回数はこのサーバーが動いている間だけ数える。確実な上限は Google Cloud の割り当てで決める)。
 * - 利用規約: Google の地図以外の地図に Places の内容を載せてはいけない。候補は文字の一覧として出し、
 *   「Google Maps」の帰属を表示する。予定の地図 (OpenStreetMap) の位置は、Google の座標ではなく
 *   Photon で別に求める。内容の保存も制限されるので、結果は覚えておかない (端末にも cacheable: false)。
 */

import {
  type Place,
  type PlaceSearchResult,
  type PlaceSearchService,
  TIME_ZONE_CENTERS,
} from "./place-search.js";

export const GOOGLE_ATTRIBUTION = "Google Maps";

export type GooglePlacesConfig = {
  apiKey: string;
  /** サーバー全体の 1 か月の要求の上限。0 なら絞らない。 */
  monthlyLimit: number;
};

const ENDPOINT = "https://places.googleapis.com/v1/places:autocomplete";
const RESULT_LIMIT = 6;
const USER_LIMIT_PER_MINUTE = 30;
const TIMEOUT_MS = 5000;
/** 既定の 1 か月の上限。無料枠 (Autocomplete は 1 か月 10,000 回) に収まるよう少なめにする。 */
const DEFAULT_MONTHLY_LIMIT = 9000;
/** locationBias の円の半径の上限 (Places API の決まり)。 */
const BIAS_RADIUS_M = 50_000;

/** API キーが無ければ null (Photon を使う)。 */
export function loadGooglePlacesConfig(
  env: Record<string, string | undefined>,
): GooglePlacesConfig | null {
  const apiKey = env.GOOGLE_PLACES_API_KEY?.trim();
  if (!apiKey) return null;
  const limit = Number(env.GOOGLE_PLACES_MONTHLY_LIMIT);
  return {
    apiKey,
    monthlyLimit:
      env.GOOGLE_PLACES_MONTHLY_LIMIT?.trim() &&
      Number.isInteger(limit) &&
      limit >= 0
        ? limit
        : DEFAULT_MONTHLY_LIMIT,
  };
}

type FormattableText = { text?: string };
type Suggestion = {
  placePrediction?: {
    placeId?: string;
    text?: FormattableText;
    structuredFormat?: {
      mainText?: FormattableText;
      secondaryText?: FormattableText;
    };
  };
};

/** 日本の住所の先頭に付く国名 (「日本、東京都…」) は、予定の場所には要らないので外す。 */
function trimCountry(address: string): string {
  return address.replace(/^日本[、,]\s*/, "").trim();
}

export function toGooglePlace(suggestion: Suggestion): Place | null {
  const prediction = suggestion.placePrediction;
  if (!prediction?.placeId) return null;
  const main = prediction.structuredFormat?.mainText?.text?.trim() || null;
  const address = trimCountry(
    prediction.structuredFormat?.secondaryText?.text ?? "",
  );
  const label = main
    ? address
      ? `${main}, ${address}`
      : main
    : trimCountry(prediction.text?.text ?? "");
  if (!label) return null;
  return {
    id: `google:${prediction.placeId}`,
    name: main,
    address,
    label,
    lat: null,
    lon: null,
  };
}

function monthOf(time: number): string {
  return new Date(time).toISOString().slice(0, 7);
}

export function createGooglePlaces(
  config: GooglePlacesConfig,
  {
    fetch: fetchImpl = fetch,
    now = Date.now,
  }: { fetch?: typeof fetch; now?: () => number } = {},
): PlaceSearchService {
  const usage = new Map<string, number[]>();
  let month = monthOf(now());
  let monthCount = 0;

  function allow(userId: string): boolean {
    const current = now();
    if (monthOf(current) !== month) {
      month = monthOf(current);
      monthCount = 0;
    }
    if (config.monthlyLimit > 0 && monthCount >= config.monthlyLimit) {
      return false;
    }
    const recent = (usage.get(userId) ?? []).filter(
      (at) => current - at < 60_000,
    );
    if (recent.length >= USER_LIMIT_PER_MINUTE) {
      usage.set(userId, recent);
      return false;
    }
    recent.push(current);
    usage.set(userId, recent);
    monthCount += 1;
    if (usage.size > 1000) {
      for (const [id, times] of usage) {
        if (times.every((at) => current - at >= 60_000)) usage.delete(id);
      }
    }
    return true;
  }

  const empty: PlaceSearchResult = {
    enabled: true,
    places: [],
    attribution: GOOGLE_ATTRIBUTION,
    provider: "google",
    cacheable: false,
  };

  return {
    async search(userId, rawQuery, options = {}) {
      const query = rawQuery.trim();
      if (!query) return empty;
      if (!allow(userId)) return { enabled: true, error: "rate_limited" };
      const lang = options.lang?.trim();
      const center = options.timeZone
        ? TIME_ZONE_CENTERS[options.timeZone]
        : undefined;
      const body: Record<string, unknown> = { input: query };
      if (lang) body.languageCode = lang;
      if (center) {
        body.locationBias = {
          circle: {
            center: { latitude: center[0], longitude: center[1] },
            radius: BIAS_RADIUS_M,
          },
        };
      }
      try {
        const response = await fetchImpl(ENDPOINT, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Goog-Api-Key": config.apiKey,
            // 要る項目だけを返させる (返す項目で料金は変わらないが、応答を小さくする)。
            "X-Goog-FieldMask":
              "suggestions.placePrediction.placeId,suggestions.placePrediction.text.text,suggestions.placePrediction.structuredFormat",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.status === 429) {
          return { enabled: true, error: "rate_limited" };
        }
        if (!response.ok) return { enabled: true, error: "unavailable" };
        const data = (await response.json()) as { suggestions?: Suggestion[] };
        const seen = new Set<string>();
        const places: Place[] = [];
        for (const suggestion of data.suggestions ?? []) {
          const place = toGooglePlace(suggestion);
          if (!place || seen.has(place.label)) continue;
          seen.add(place.label);
          places.push(place);
          if (places.length >= RESULT_LIMIT) break;
        }
        return { ...empty, places };
      } catch {
        return { enabled: true, error: "unavailable" };
      }
    },
  };
}
