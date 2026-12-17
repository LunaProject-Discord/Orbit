"use client";

import { cn } from "cn";
import { HistoryIcon, MapPinIcon } from "lucide-react";
import {
  type ComponentProps,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Input } from "@/components/ui/input";
import { Spinner } from "@/components/ui/spinner";
import { type Place, recordPlacePick } from "@/lib/calendar/api";
import { forgetLocationMap } from "@/lib/calendar/location-map";
import {
  rankLocations,
  useEventLocations,
  usePlaceSearch,
} from "@/lib/calendar/locations";
import { isImeKey } from "@/lib/ime";

type Item =
  | { kind: "past"; key: string; label: string }
  | { kind: "place"; key: string; label: string; place: Place };

type Props = Omit<
  ComponentProps<typeof Input>,
  "value" | "onChange" | "type"
> & {
  value: string;
  onValueChange: (value: string) => void;
};

/** OpenStreetMap の出典のページ (ODbL で出典の表示が要る)。 */
const OSM_COPYRIGHT_URL = "https://www.openstreetmap.org/copyright";

/**
 * 予定の「場所」の欄。入力に合わせて、過去の予定で使った場所と、地図サービスで見つけた施設・住所を
 * 候補に出す。空の欄にフォーカスしたときは、よく使う場所を出す。
 * ↑↓ で選び、Enter / Tab で入れる。何も選んでいなければ Enter はふだんどおり (フォームの保存)。
 */
export function LocationInput({
  value,
  onValueChange,
  onKeyDown,
  onFocus,
  onBlur,
  disabled,
  className,
  ...props
}: Props) {
  const listId = useId();
  const [focused, setFocused] = useState(false);
  // 候補を選んだ・Esc で閉じたあとは、入力が変わるまで出さない。
  const [dismissedFor, setDismissedFor] = useState<string | null>(null);
  const [active, setActive] = useState(-1);
  // 地図に問い合わせるのは、フォーカスしてから入力したときだけ (開いただけの既存の場所では探さない)。
  const [typed, setTyped] = useState(false);
  const query = value.trim();
  const wanted = focused && !disabled && dismissedFor !== value;

  const locations = useEventLocations();
  const past = wanted ? rankLocations(locations, query, query ? 4 : 5) : [];
  const search = usePlaceSearch(query, wanted && typed && query.length > 0);
  const pastKeys = new Set(past.map((entry) => entry.location.toLowerCase()));
  const items: Item[] = [
    ...past.map(
      (entry): Item => ({
        kind: "past",
        key: `past:${entry.location}`,
        label: entry.location,
      }),
    ),
    ...search.places
      .filter((place) => !pastKeys.has(place.label.toLowerCase()))
      .slice(0, 5)
      .map(
        (place): Item => ({
          kind: "place",
          key: `place:${place.id}`,
          label: place.label,
          place,
        }),
      ),
  ];
  const showLoading = wanted && search.loading;
  const open = wanted && (items.length > 0 || showLoading);
  const activeIndex = active < items.length ? active : -1;

  // 入力が変わったら、何も選んでいない状態に戻す。
  const [lastValue, setLastValue] = useState(value);
  if (lastValue !== value) {
    setLastValue(value);
    setActive(-1);
  }

  const pick = (item: Item) => {
    if (item.kind === "place") {
      // 選んだ場所を覚えてもらい、地図はその場所で出す (名前が地図サービスと違っても出るように)。
      const label = item.label;
      recordPlacePick(label, item.place)
        .then(() => forgetLocationMap(label))
        .catch(() => {
          // 覚えられなくても、場所の文字は入る (地図は名前の照らし合わせで出す)。
        });
    }
    onValueChange(item.label);
    setDismissedFor(item.label);
    setActive(-1);
  };

  const ref = useRef<HTMLDivElement | null>(null);
  const [placement, setPlacement] = useState<{
    above: boolean;
    maxHeight: number | undefined;
  }>({ above: false, maxHeight: undefined });
  // 下に入りきらず、上のほうが広いときは上に出す。予定の編集画面のようにスクロールする枠の中では、
  // 枠の外は切れて見えないので、枠の中に収まる高さにする。
  const itemCount = items.length + (showLoading ? 1 : 0);
  // biome-ignore lint/correctness/useExhaustiveDependencies: 候補の数が変わったら測り直す。
  useLayoutEffect(() => {
    if (!open) return;
    const element = ref.current;
    const parent = element?.parentElement;
    if (!element || !parent) return;
    const rect = parent.getBoundingClientRect();
    let top = 0;
    let bottom = window.visualViewport?.height ?? window.innerHeight;
    for (let node = parent.parentElement; node; node = node.parentElement) {
      const overflow = getComputedStyle(node).overflowY;
      if (
        overflow === "auto" ||
        overflow === "scroll" ||
        overflow === "hidden"
      ) {
        const box = node.getBoundingClientRect();
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
        break;
      }
    }
    const below = bottom - rect.bottom - 8;
    const room = rect.top - top - 8;
    const height = element.scrollHeight;
    const above = below < height && room > below;
    const space = above ? room : below;
    setPlacement({
      above,
      maxHeight: space < height ? Math.max(space, 120) : undefined,
    });
  }, [open, itemCount]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    ref.current
      ?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`)
      ?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex]);

  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (!open || isImeKey(event.nativeEvent)) return false;
    const move = (delta: number) => {
      event.preventDefault();
      if (items.length === 0) return true;
      const start =
        activeIndex < 0 ? (delta > 0 ? -1 : items.length) : activeIndex;
      setActive((start + delta + items.length) % items.length);
      return true;
    };
    switch (event.key) {
      case "ArrowDown":
        return move(1);
      case "ArrowUp":
        return move(-1);
      case "Enter":
      case "Tab": {
        if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
          return false;
        }
        const item = items[activeIndex];
        if (!item) return false;
        event.preventDefault();
        pick(item);
        return true;
      }
      case "Escape":
        event.preventDefault();
        // ダイアログを閉じる Esc として扱われないようにする。
        event.stopPropagation();
        setDismissedFor(value);
        return true;
      default:
        return false;
    }
  }

  const pastCount = items.filter((item) => item.kind === "past").length;
  const placeItems = items.length - pastCount;

  return (
    <div className="relative min-w-0">
      <Input
        {...props}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={
          open && activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined
        }
        autoComplete="off"
        disabled={disabled}
        value={value}
        onChange={(event) => {
          setTyped(true);
          onValueChange(event.target.value);
        }}
        onKeyDown={(event) => {
          if (handleKeyDown(event)) return;
          onKeyDown?.(event);
        }}
        onFocus={(event) => {
          setFocused(true);
          onFocus?.(event);
        }}
        onBlur={(event) => {
          setFocused(false);
          setTyped(false);
          setDismissedFor(null);
          onBlur?.(event);
        }}
        className={className}
      />
      {open && (
        <div
          ref={ref}
          id={listId}
          role="listbox"
          aria-label="場所の候補"
          // 押しても入力欄のフォーカスを保つ。
          onPointerDown={(event) => event.preventDefault()}
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            "absolute right-0 left-0 z-50 max-h-80 min-w-64 overflow-y-auto overscroll-contain rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 animate-in fade-in-0 zoom-in-95",
            placement.above ? "bottom-full mb-1" : "top-full mt-1",
          )}
          style={{ maxHeight: placement.maxHeight }}
        >
          {pastCount > 0 && (
            <div className="px-2 pt-1.5 pb-1 text-muted-foreground text-xs">
              過去の予定
            </div>
          )}
          {items.map((item, index) => (
            <div key={item.key}>
              {item.kind === "place" && index === pastCount && (
                <div
                  className={cn(
                    "px-2 pb-1 text-muted-foreground text-xs",
                    pastCount > 0 ? "mt-1 border-t pt-2" : "pt-1.5",
                  )}
                >
                  地図
                </div>
              )}
              {/* biome-ignore lint/a11y/useKeyWithClickEvents: キー操作は入力欄 (combobox) で受ける。 */}
              <div
                id={`${listId}-${index}`}
                role="option"
                tabIndex={-1}
                aria-selected={index === activeIndex}
                data-index={index}
                onPointerMove={() => {
                  if (index !== activeIndex) setActive(index);
                }}
                onClick={() => pick(item)}
                className="flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 outline-none aria-selected:bg-accent aria-selected:text-accent-foreground pointer-coarse:min-h-11"
              >
                {item.kind === "past" ? (
                  <>
                    <HistoryIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {item.label}
                    </span>
                  </>
                ) : (
                  <>
                    <MapPinIcon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-sm">
                        {item.place.name ?? item.place.address}
                      </span>
                      {item.place.name && item.place.address && (
                        <span className="truncate text-muted-foreground text-xs">
                          {item.place.address}
                        </span>
                      )}
                    </span>
                  </>
                )}
              </div>
            </div>
          ))}
          {showLoading && placeItems === 0 && (
            <div
              className={cn(
                "flex items-center gap-2 px-2 py-2 text-muted-foreground text-xs",
                pastCount > 0 && "mt-1 border-t",
              )}
            >
              <Spinner className="size-3.5" />
              地図で探しています…
            </div>
          )}
          {placeItems > 0 && search.attribution && (
            <div className="px-2 pt-1.5 pb-1 text-right text-[11px] text-muted-foreground">
              {search.provider === "google" ? (
                // Google Places の帰属。Google のロゴの代わりに文字で「Google Maps」と出す
                // (帰属の決まりで、ロゴが入らないときに認められている書き方)。
                <span translate="no" className="font-medium">
                  {search.attribution}
                </span>
              ) : (
                <a
                  href={OSM_COPYRIGHT_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="underline-offset-2 hover:underline"
                >
                  {search.attribution}
                </a>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
