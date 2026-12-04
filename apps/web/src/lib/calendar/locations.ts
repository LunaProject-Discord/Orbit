import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { ApiError, getToken } from "@/lib/api";
import {
  type EventLocation,
  getEventLocations,
  type Place,
  searchPlaces,
} from "@/lib/calendar/api";

/**
 * 予定の「場所」の候補。
 * - 過去の予定で使った場所: 上位 MAX_LOCATIONS 件を一度だけ取得して手元に持ち、絞り込みは rankLocations で行う。
 * - 地図サービスの施設・住所: 入力が止まってから、サーバー経由で問い合わせる (usePlaceSearch)。
 */

/** 手元に持つ件数の上限。 */
const MAX_LOCATIONS = 1000;
/** これより古ければ、次に使うときに取得し直す。 */
const STALE_MS = 60_000;

type State = {
  locations: EventLocation[];
  fetchedAt: number;
  token: string | null;
};

const EMPTY: State = { locations: [], fetchedAt: 0, token: null };
let state: State = EMPTY;
let pending: Promise<void> | null = null;
const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function read() {
  return state;
}

function emit() {
  for (const listener of listeners) listener();
}

/** 過去の場所を取得し直す (古ければ)。失敗しても手元の候補はそのまま。 */
export function refreshEventLocations(force = false): Promise<void> {
  const token = getToken();
  if (state.fetchedAt && state.token !== token) {
    state = EMPTY;
    emit();
  }
  if (!token) return Promise.resolve();
  if (pending) return pending;
  if (!force && state.fetchedAt && Date.now() - state.fetchedAt < STALE_MS) {
    return Promise.resolve();
  }
  pending = getEventLocations({ limit: MAX_LOCATIONS })
    .then((locations) => {
      if (getToken() !== token) return;
      state = { locations, fetchedAt: Date.now(), token };
      emit();
    })
    .catch(() => {
      // オフラインなど。次に使うときにもう一度試す。
    })
    .finally(() => {
      pending = null;
    });
  return pending;
}

/** 保存した予定の場所を、取得し直すまでの間も候補に出す。 */
export function rememberEventLocation(location: string) {
  const text = location.trim();
  if (!text || /^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(text)) return;
  const key = text.toLowerCase();
  const existing = state.locations.find(
    (entry) => entry.location.toLowerCase() === key,
  );
  const entry: EventLocation = {
    location: text,
    count: (existing?.count ?? 0) + 1,
    lastAt: new Date().toISOString(),
    score: (existing?.score ?? 0) + 1,
  };
  state = {
    ...state,
    locations: [
      entry,
      ...state.locations.filter((other) => other !== existing),
    ].sort((a, b) => b.score - a.score),
  };
  emit();
}

/** 手元にある過去の場所の全件。使い始めたとき (と古くなったとき) に取得する。 */
export function useEventLocations(): EventLocation[] {
  const current = useSyncExternalStore(subscribe, read, () => EMPTY);
  useEffect(() => {
    void refreshEventLocations();
  }, []);
  return current.locations;
}

function normalize(text: string): string {
  return text.normalize("NFKC").toLowerCase();
}

/**
 * 入力に合う過去の場所を返す。空なら、よく使う順に上から返す。
 * 先頭から合うもの → 語の先頭から合うもの → 途中に含まれるもの の順で、同じ強さの中はサーバーの並び。
 * 入力と同じものは出さない (選んでも何も変わらない)。
 */
export function rankLocations(
  locations: readonly EventLocation[],
  query: string,
  limit = 5,
): EventLocation[] {
  const q = normalize(query.trim());
  if (!q) return locations.slice(0, limit);
  const tokens = q.split(/\s+/).filter(Boolean);
  const matched: { entry: EventLocation; strength: number; index: number }[] =
    [];
  locations.forEach((entry, index) => {
    const text = normalize(entry.location);
    if (text === q) return;
    let weakest = 3;
    for (const token of tokens) {
      let strength = 0;
      if (text.startsWith(token)) strength = 3;
      else if (
        text.split(/[\s,、・/()（）]+/).some((word) => word.startsWith(token))
      )
        strength = 2;
      else if (text.includes(token)) strength = 1;
      if (strength === 0) return;
      weakest = Math.min(weakest, strength);
    }
    matched.push({ entry, strength: weakest, index });
  });
  matched.sort((a, b) => b.strength - a.strength || a.index - b.index);
  return matched.slice(0, limit).map((item) => item.entry);
}

/** 入力が止まってから地図サービスに問い合わせるまでの時間。 */
const PLACE_DEBOUNCE_MS = 350;
/** これより短い入力では問い合わせない。 */
const PLACE_MIN_LENGTH = 2;

type PlaceCacheEntry = {
  places: Place[];
  attribution: string;
  provider: "osm" | "google";
};
const placeCache = new Map<string, PlaceCacheEntry>();
/** サーバーが地図サービスを止めている (PLACE_SEARCH=off) と分かったら、問い合わせない。 */
let placesDisabled = false;

export type PlaceSearchState = {
  places: Place[];
  /** 出典 (結果があるときに必ず表示する)。 */
  attribution: string | null;
  /** 候補を出した地図サービス。出典の出し方を変える。 */
  provider: "osm" | "google" | null;
  loading: boolean;
};

const IDLE: PlaceSearchState = {
  places: [],
  attribution: null,
  provider: null,
  loading: false,
};

/** 端末の言語とタイムゾーン。近い地域の結果を前に出すのに使う。 */
export function placeLocale() {
  const lang =
    typeof navigator !== "undefined" ? navigator.language : undefined;
  let timeZone: string | undefined;
  try {
    timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    timeZone = undefined;
  }
  return { lang, timeZone };
}

/**
 * 入力に合う施設・住所 (地図サービス)。enabled が false の間と、短い入力・オフラインでは問い合わせない。
 * 同じ語の結果は画面を開いている間は覚えておく。
 */
export function usePlaceSearch(
  query: string,
  enabled: boolean,
): PlaceSearchState {
  const q = query.trim();
  const key = q.normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
  const online = typeof navigator === "undefined" || navigator.onLine !== false;
  const active =
    enabled &&
    online &&
    !placesDisabled &&
    Array.from(q).length >= PLACE_MIN_LENGTH;
  const [result, setResult] = useState<{
    key: string;
    state: PlaceSearchState;
  } | null>(null);

  useEffect(() => {
    if (!active || placeCache.has(key)) return;
    const controller = new AbortController();
    setResult({ key, state: { ...IDLE, loading: true } });
    const timer = setTimeout(() => {
      const { lang, timeZone } = placeLocale();
      searchPlaces(q, { lang, timeZone, signal: controller.signal })
        .then((response) => {
          if (!response.enabled) {
            placesDisabled = true;
            setResult({ key, state: IDLE });
            return;
          }
          const entry: PlaceCacheEntry = {
            places: response.places,
            attribution: response.attribution,
            provider: response.provider ?? "osm",
          };
          // Google Places の結果は、利用規約で保存が制限されるので覚えておかない。
          if (response.cacheable !== false) placeCache.set(key, entry);
          if (placeCache.size > 200) {
            const oldest = placeCache.keys().next().value;
            if (oldest !== undefined) placeCache.delete(oldest);
          }
          setResult({ key, state: { ...entry, loading: false } });
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          // 回数の上限 (429) や地図サービスの不調 (502)、オフライン。過去の場所だけを出す。
          if (!(error instanceof ApiError) || error.status !== 401) {
            setResult({ key, state: IDLE });
          }
        });
    }, PLACE_DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, key, q]);

  return useMemo(() => {
    if (!active) return IDLE;
    const cached = placeCache.get(key);
    if (cached) return { ...cached, loading: false };
    if (result?.key === key) return result.state;
    return { ...IDLE, loading: true };
  }, [active, key, result]);
}

/** テスト用: 覚えている結果を捨てる。 */
export function resetLocationCaches() {
  state = EMPTY;
  pending = null;
  placeCache.clear();
  placesDisabled = false;
  emit();
}
