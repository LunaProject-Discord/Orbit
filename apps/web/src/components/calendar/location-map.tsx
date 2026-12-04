"use client";

import { cn } from "cn";
import { ExternalLinkIcon, MinusIcon, PlusIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  cachedTile,
  loadTile,
  type MapTarget,
  mapAppUrl,
  tilesFor,
  useLocationMap,
} from "@/lib/calendar/location-map";

/** 最初の拡大率 (建物と周りの道が分かるくらい)。 */
const DEFAULT_ZOOM = 16;
const MIN_ZOOM = 3;

/** 地図の画像 1 枚。読み込めるまでは地の色のまま。 */
function Tile({
  z,
  x,
  y,
  left,
  top,
}: {
  z: number;
  x: number;
  y: number;
  left: number;
  top: number;
}) {
  const [url, setUrl] = useState(() => cachedTile(z, x, y));
  useEffect(() => {
    let alive = true;
    const cached = cachedTile(z, x, y);
    setUrl(cached);
    if (!cached) {
      loadTile(z, x, y)
        .then((next) => {
          if (alive) setUrl(next);
        })
        .catch(() => {
          // 取得できなかったタイルは地の色のまま。
        });
    }
    return () => {
      alive = false;
    };
  }, [z, x, y]);
  if (!url) return null;
  return (
    // biome-ignore lint/performance/noImgElement: サーバーから取得した地図の画像 (blob URL) をそのまま並べる。
    <img
      src={url}
      alt=""
      draggable={false}
      className="pointer-events-none absolute size-64 max-w-none select-none dark:brightness-[0.8] dark:contrast-[1.1] dark:invert dark:hue-rotate-180"
      style={{ left, top }}
    />
  );
}

/** 位置が分かっている場所の小さな地図。押すと地図アプリで開く。 */
export function LocationMapView({
  target,
  label,
  className,
}: {
  target: MapTarget;
  /** 地図の説明 (場所の文字)。 */
  label: string;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [zoom, setZoom] = useState(Math.min(DEFAULT_ZOOM, target.maxZoom));

  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    const measure = () =>
      setSize({ width: element.clientWidth, height: element.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const url = mapAppUrl(target.lat, target.lon);
  const tiles =
    target.tileAttribution !== null && size.width > 0
      ? tilesFor(target.lat, target.lon, zoom, size.width, size.height)
      : [];
  const attribution = [
    ...new Set(
      [target.tileAttribution, target.attribution].filter(
        (text): text is string => !!text,
      ),
    ),
  ].join(" · ");

  if (target.tileAttribution === null) {
    // 地図の画像を止めているサーバー。地図アプリへのリンクだけを出す。
    return (
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className={cn(
          "inline-flex items-center gap-1 text-primary text-xs underline-offset-4 hover:underline",
          className,
        )}
      >
        地図アプリで開く
        <ExternalLinkIcon className="size-3" />
      </a>
    );
  }

  return (
    <div
      ref={ref}
      className={cn(
        "relative h-36 overflow-hidden rounded-lg bg-muted ring-1 ring-foreground/10",
        className,
      )}
      data-location-map
    >
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        aria-label={`${label} を地図アプリで開く`}
        className="absolute inset-0 block outline-none focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
      >
        {tiles.map((tile) => (
          <Tile key={`${tile.z}/${tile.x}/${tile.y}/${tile.left}`} {...tile} />
        ))}
        {/* 場所の印。先端が中心に来るように置く。 */}
        <svg
          viewBox="0 0 24 32"
          aria-hidden="true"
          className="-translate-x-1/2 -translate-y-full pointer-events-none absolute top-1/2 left-1/2 h-8 w-6 drop-shadow"
        >
          <path
            d="M12 0C5.4 0 0 5.2 0 11.7 0 20.5 12 32 12 32s12-11.5 12-20.3C24 5.2 18.6 0 12 0z"
            className="fill-primary"
          />
          <circle
            cx="12"
            cy="11.5"
            r="4.5"
            className="fill-primary-foreground"
          />
        </svg>
      </a>
      <div className="absolute top-2 right-2 flex flex-col overflow-hidden rounded-md bg-background/90 shadow-sm ring-1 ring-foreground/10">
        <button
          type="button"
          aria-label="拡大"
          disabled={zoom >= target.maxZoom}
          onClick={() =>
            setZoom((value) => Math.min(value + 1, target.maxZoom))
          }
          className="flex size-7 items-center justify-center text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
        >
          <PlusIcon className="size-3.5" />
        </button>
        <button
          type="button"
          aria-label="縮小"
          disabled={zoom <= MIN_ZOOM}
          onClick={() => setZoom((value) => Math.max(value - 1, MIN_ZOOM))}
          className="flex size-7 items-center justify-center border-t text-foreground outline-none hover:bg-accent focus-visible:bg-accent disabled:opacity-40"
        >
          <MinusIcon className="size-3.5" />
        </button>
      </div>
      {attribution && (
        <a
          href="https://www.openstreetmap.org/copyright"
          target="_blank"
          rel="noreferrer"
          className="absolute right-0 bottom-0 rounded-tl-md bg-background/80 px-1.5 py-0.5 text-[10px] text-muted-foreground leading-tight hover:underline"
        >
          {attribution}
        </a>
      )}
    </div>
  );
}

/**
 * 予定の場所が地図で表せるときだけ、その地図を出す。表せない・まだ分からないときは何も出さない。
 * 編集中の欄に使うときは delay を付けて、打つたびに問い合わせないようにする。
 */
export function LocationMap({
  location,
  delay,
  enabled,
  className,
}: {
  location: string | null | undefined;
  delay?: number;
  enabled?: boolean;
  className?: string;
}) {
  const target = useLocationMap(location, { delay, enabled });
  if (!target || !location) return null;
  if (target.embedUrl) {
    return (
      <iframe
        key={target.embedUrl}
        src={target.embedUrl}
        title={`${location.trim()} の地図`}
        loading="lazy"
        // Maps Embed API のキーはリファラで制限するので、オリジンだけを送る。
        referrerPolicy="strict-origin-when-cross-origin"
        allowFullScreen
        className={cn(
          "h-48 w-full rounded-lg border-0 bg-muted ring-1 ring-foreground/10",
          className,
        )}
      />
    );
  }
  return (
    <LocationMapView
      key={`${target.lat},${target.lon}`}
      target={target}
      label={location.trim()}
      className={className}
    />
  );
}
