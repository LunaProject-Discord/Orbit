/**
 * 予定の場所の地図に使う画像 (ラスタータイル、256px 四方)。
 *
 * 既定は OpenStreetMap の標準タイル (tile.openstreetmap.org)。API キーも契約も要らないが、
 * 利用規約 (https://operations.osmfoundation.org/policies/tiles/) で、アプリを示す User-Agent、
 * 取得したタイルの再利用 (キャッシュ)、出典の表示が求められ、大量の利用は許可が要る。そのため、
 * - 端末から直接ではなく、このサーバーが取得して 7 日間覚えておく (同じタイルは問い合わせ直さない)。
 * - 利用者ごとに 1 分あたりの取得の回数を絞る。
 * - 画面に「© OpenStreetMap contributors」を出す。
 * MAP_TILE_URL で別のタイル (自分で動かすものなど) に向けられる。MAP_TILES=off で地図を止める。
 */

export type MapTileConfig = {
  enabled: boolean;
  /** {z} {x} {y} を含む URL。 */
  urlTemplate: string;
  /** 画面に出す出典。 */
  attribution: string;
  maxZoom: number;
};

export type MapTileResult =
  | { body: ArrayBuffer; contentType: string }
  | { error: "disabled" | "rate_limited" | "unavailable" | "bad_request" };

export type MapTileService = {
  config: MapTileConfig;
  get(userId: string, z: number, x: number, y: number): Promise<MapTileResult>;
};

const DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
const DEFAULT_ATTRIBUTION = "© OpenStreetMap contributors";

/** 覚えておく時間と、合計の大きさの上限。 */
const CACHE_TTL_MS = 7 * 24 * 60 * 60_000;
const CACHE_MAX_BYTES = 64 * 1024 * 1024;
/** 利用者ごとの、1 分あたりの取得の上限 (覚えているタイルは数えない)。地図 1 枚で 6〜9 枚ほど。 */
const USER_LIMIT_PER_MINUTE = 120;
const TIMEOUT_MS = 8000;

export function loadMapTileConfig(
  env: Record<string, string | undefined>,
): MapTileConfig {
  const mode = env.MAP_TILES?.trim().toLowerCase();
  const urlTemplate = env.MAP_TILE_URL?.trim() || DEFAULT_TILE_URL;
  const maxZoom = Number(env.MAP_TILE_MAX_ZOOM);
  return {
    enabled: mode !== "off" && mode !== "false",
    urlTemplate,
    attribution:
      env.MAP_TILE_ATTRIBUTION?.trim() ||
      (env.MAP_TILE_URL?.trim() ? "" : DEFAULT_ATTRIBUTION),
    maxZoom:
      Number.isInteger(maxZoom) && maxZoom > 0 && maxZoom <= 19 ? maxZoom : 19,
  };
}

export function createMapTiles(
  config: MapTileConfig,
  {
    fetch: fetchImpl = fetch,
    now = Date.now,
  }: { fetch?: typeof fetch; now?: () => number } = {},
): MapTileService {
  const cache = new Map<
    string,
    { at: number; body: ArrayBuffer; contentType: string }
  >();
  let cacheBytes = 0;
  const inflight = new Map<string, Promise<MapTileResult>>();
  const usage = new Map<string, number[]>();

  function remember(key: string, body: ArrayBuffer, contentType: string) {
    const old = cache.get(key);
    if (old) {
      cacheBytes -= old.body.byteLength;
      cache.delete(key);
    }
    cache.set(key, { at: now(), body, contentType });
    cacheBytes += body.byteLength;
    while (cacheBytes > CACHE_MAX_BYTES) {
      const oldest = cache.keys().next();
      if (oldest.done) break;
      const entry = cache.get(oldest.value);
      if (entry) cacheBytes -= entry.body.byteLength;
      cache.delete(oldest.value);
    }
  }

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
    if (usage.size > 1000) {
      for (const [id, times] of usage) {
        if (times.every((at) => current - at >= 60_000)) usage.delete(id);
      }
    }
    return true;
  }

  async function download(z: number, x: number, y: number) {
    const url = config.urlTemplate
      .replace("{z}", String(z))
      .replace("{x}", String(x))
      .replace("{y}", String(y));
    try {
      const response = await fetchImpl(url, {
        headers: {
          Accept: "image/png,image/*",
          "User-Agent": "orbit-server (calendar event location maps)",
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.status === 429) return { error: "rate_limited" } as const;
      const contentType = response.headers.get("content-type") ?? "";
      if (!response.ok || !contentType.startsWith("image/")) {
        return { error: "unavailable" } as const;
      }
      const body = await response.arrayBuffer();
      remember(`${z}/${x}/${y}`, body, contentType);
      return { body, contentType };
    } catch {
      return { error: "unavailable" } as const;
    }
  }

  return {
    config,
    async get(userId, z, x, y) {
      if (!config.enabled) return { error: "disabled" };
      const size = 2 ** z;
      if (z > config.maxZoom || x >= size || y >= size) {
        return { error: "bad_request" };
      }
      const key = `${z}/${x}/${y}`;
      const cached = cache.get(key);
      if (cached && now() - cached.at < CACHE_TTL_MS) {
        return { body: cached.body, contentType: cached.contentType };
      }
      const running = inflight.get(key);
      if (running) return running;
      if (!allow(userId)) return { error: "rate_limited" };
      const task = download(z, x, y).finally(() => inflight.delete(key));
      inflight.set(key, task);
      return task;
    },
  };
}
