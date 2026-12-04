import { useEffect, useState } from "react";
import {
  fetchMapTile,
  type GeocodeResponse,
  geocodeLocation,
} from "@/lib/calendar/api";
import { placeLocale } from "@/lib/calendar/locations";

/**
 * 予定の場所の地図。場所の文字から位置を求め (サーバーが地図サービスへ中継)、地図の画像を
 * サーバー経由で取得する。どちらも画面を開いている間は覚えておく。
 */

export type MapTarget = {
  /** Google マップの埋め込みの URL。あれば、タイルの代わりにこれを出す (lat / lon は 0)。 */
  embedUrl?: string;
  lat: number;
  lon: number;
  /** 地図の画像の出典。null なら地図の画像は出さない (地図アプリへのリンクだけ)。 */
  tileAttribution: string | null;
  maxZoom: number;
  /** 位置を求めた地図サービスの出典。 */
  attribution: string;
};

const geocodeCache = new Map<string, MapTarget | null>();
let geocodeDisabled = false;
/** 地図を忘れた場所を、表示中の地図に知らせる (問い合わせ直す)。 */
const forgetListeners = new Set<(key: string) => void>();

function key(location: string): string {
  return location.trim().normalize("NFKC").toLowerCase().replace(/\s+/g, " ");
}

function toTarget(response: GeocodeResponse): MapTarget | null {
  if (!response.enabled) return null;
  if (response.embed) {
    return {
      embedUrl: response.embed.url,
      lat: 0,
      lon: 0,
      tileAttribution: null,
      maxZoom: 19,
      attribution: response.attribution,
    };
  }
  if (!response.place) return null;
  if (response.place.lat === null || response.place.lon === null) return null;
  return {
    lat: response.place.lat,
    lon: response.place.lon,
    tileAttribution: response.tiles?.attribution ?? null,
    maxZoom: response.tiles?.maxZoom ?? 19,
    attribution: response.attribution,
  };
}

/**
 * 場所の文字が地図で表せるなら、その位置。分からない・表せない間は null。
 * delay だけ文字が変わらなければ問い合わせる (編集中の欄で、打つたびに問い合わせないため)。
 */
export function useLocationMap(
  location: string | null | undefined,
  { delay = 0, enabled = true }: { delay?: number; enabled?: boolean } = {},
): MapTarget | null {
  const text = location?.trim() ?? "";
  const k = key(text);
  // URL だけの場所 (オンライン会議) と短すぎる文字は地図にしない。
  const active =
    enabled &&
    !geocodeDisabled &&
    Array.from(text).length >= 2 &&
    !/^[a-z][a-z0-9+.-]*:\/\/\S*$/i.test(text);
  const [result, setResult] = useState<{
    key: string;
    target: MapTarget | null;
  } | null>(null);
  // forgetLocationMap で忘れたら増やして、問い合わせ直す。
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const listener = (forgotten: string) => {
      if (forgotten !== k) return;
      setResult(null);
      setGeneration((value) => value + 1);
    };
    forgetListeners.add(listener);
    return () => {
      forgetListeners.delete(listener);
    };
  }, [k]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: generation が変わったら問い合わせ直す。
  useEffect(() => {
    if (!active || geocodeCache.has(k)) return;
    if (typeof navigator !== "undefined" && navigator.onLine === false) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const { lang, timeZone } = placeLocale();
      geocodeLocation(text, { lang, timeZone, signal: controller.signal })
        .then((response) => {
          if (!response.enabled) geocodeDisabled = true;
          const target = toTarget(response);
          geocodeCache.set(k, target);
          if (geocodeCache.size > 300) {
            const oldest = geocodeCache.keys().next().value;
            if (oldest !== undefined) geocodeCache.delete(oldest);
          }
          setResult({ key: k, target });
        })
        .catch(() => {
          // 回数の上限や地図サービスの不調、オフライン。地図を出さない (次に開いたときにもう一度試す)。
        });
    }, delay);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [active, k, text, delay, generation]);

  if (!active) return null;
  if (geocodeCache.has(k)) return geocodeCache.get(k) ?? null;
  return result?.key === k ? result.target : null;
}

/** 取得した地図の画像 (タイルの番号 → オブジェクト URL)。古いものから捨てる。 */
const tileUrls = new Map<string, string>();
const tileRequests = new Map<string, Promise<string>>();
const TILE_CACHE_MAX = 300;

export function loadTile(z: number, x: number, y: number): Promise<string> {
  const id = `${z}/${x}/${y}`;
  const cached = tileUrls.get(id);
  if (cached) return Promise.resolve(cached);
  const running = tileRequests.get(id);
  if (running) return running;
  const task = fetchMapTile(z, x, y)
    .then((blob) => {
      const url = URL.createObjectURL(blob);
      tileUrls.set(id, url);
      while (tileUrls.size > TILE_CACHE_MAX) {
        const oldest = tileUrls.keys().next();
        if (oldest.done) break;
        const old = tileUrls.get(oldest.value);
        tileUrls.delete(oldest.value);
        // まだ表示中の画像は、読み込み済みなので取り消しても消えない。
        if (old) URL.revokeObjectURL(old);
      }
      return url;
    })
    .finally(() => tileRequests.delete(id));
  tileRequests.set(id, task);
  return task;
}

export function cachedTile(z: number, x: number, y: number): string | null {
  return tileUrls.get(`${z}/${x}/${y}`) ?? null;
}

/** 緯度・経度を、拡大率 z の世界全体の地図 (256 × 2^z px 四方) の上の位置にする。 */
export function project(
  lat: number,
  lon: number,
  z: number,
): { x: number; y: number } {
  const size = 256 * 2 ** z;
  const clamped = Math.max(-85.05112878, Math.min(85.05112878, lat));
  const rad = (clamped * Math.PI) / 180;
  return {
    x: ((lon + 180) / 360) * size,
    y: ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * size,
  };
}

/** 幅 width・高さ height の枠の中心に (lat, lon) を置くときに要るタイルと、その置き場所。 */
export function tilesFor(
  lat: number,
  lon: number,
  z: number,
  width: number,
  height: number,
): { z: number; x: number; y: number; left: number; top: number }[] {
  const center = project(lat, lon, z);
  const left = center.x - width / 2;
  const top = center.y - height / 2;
  const count = 2 ** z;
  const tiles = [];
  for (
    let ty = Math.floor(top / 256);
    ty <= Math.floor((top + height) / 256);
    ty++
  ) {
    if (ty < 0 || ty >= count) continue;
    for (
      let tx = Math.floor(left / 256);
      tx <= Math.floor((left + width) / 256);
      tx++
    ) {
      tiles.push({
        z,
        // 経度 ±180 度をまたぐときは反対側のタイルを使う。
        x: ((tx % count) + count) % count,
        y: ty,
        left: tx * 256 - left,
        top: ty * 256 - top,
      });
    }
  }
  return tiles;
}

/** 地図アプリ (Google マップ) で開く URL。 */
export function mapAppUrl(lat: number, lon: number): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(6)},${lon.toFixed(6)}`;
}

/** 場所の文字の地図を忘れる (候補から場所を選び直したとき、次に開いたら問い合わせ直す)。 */
export function forgetLocationMap(location: string) {
  const k = key(location);
  geocodeCache.delete(k);
  for (const listener of forgetListeners) listener(k);
}

/** テスト用。 */
export function resetLocationMapCaches() {
  geocodeCache.clear();
  geocodeDisabled = false;
}
