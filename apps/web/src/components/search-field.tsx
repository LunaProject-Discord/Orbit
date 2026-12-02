"use client";

import { cn } from "cn";
import { ArrowLeftIcon, SearchIcon, XIcon } from "lucide-react";
import {
  type RefObject,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Button } from "@/components/ui/button";

/**
 * 検索欄の枠 (Mail と Calendar で共通の見た目)。Mail の検索欄 (components/mail/search-bar.tsx) も
 * ここの指定を使う。
 *
 * - "popup": ツールバーの右端に置く欄。高さ 32px、幅 176px (フォーカスで左へ広がる)。
 *   置き場所の枠 (@container/pane) が 48rem より狭いときは虫めがねだけを出し、押すと広がる。
 *   ヘッダー (data-titlebar) の左側に、広がった後の幅 (24rem) を置いても余裕があるときは、
 *   最初から広がった幅で出す (useSearchRoom)。
 * - "screen": スマホの検索画面のアプリバー。左端に「←」、枠なし・高さ 40px の欄。
 */
export type SearchFieldVariant = "popup" | "screen";

/** いちばん外側 (<search>)。 */
export function searchRootClass(
  screen: boolean,
  className?: string,
  room = false,
  animate = false,
): string {
  return cn(
    "min-w-0",
    // 狭い枠では虫めがねだけを出し、押したら左へ広げてツールバーに重ねる (Discord と同じ動き)。
    // 余裕があるときは、最初から広がった幅 (w-96) で置く。
    !screen &&
      (room
        ? "relative h-8 w-96 shrink-0"
        : "relative h-8 w-8 shrink-0 @3xl/pane:w-44"),
    // サイドバーの開閉で幅が変わるときだけ、サイドバーと同じ時間と緩急で動かす (globals.css)。
    animate &&
      "transition-[width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]",
    className,
  );
}

/** 広がった後の検索欄の幅 (px。24rem。rem は 16px で数える)。 */
const SEARCH_WIDE_PX = 384;
/** 広げた後に残したい空き (px)。内容の間の普通の隙間 (8px ほど) より大きくする。 */
const SEARCH_GAP_PX = 16;

/**
 * 「←」と欄を並べる枠。popup では、フォーカスで左へ広がる部分。room が true のときは、
 * root が最初から広がった幅なので、フォーカスしても幅は変わらない。
 */
export function searchWrapperClass(screen: boolean, room = false): string {
  return cn(
    "group/search flex min-w-0 items-center",
    screen
      ? "h-full gap-1"
      : cn(
          "absolute inset-y-0 right-0 z-10 w-full rounded-md bg-background transition-[width] duration-200",
          !room && "focus-within:w-[min(24rem,calc(100cqw-2rem))]",
        ),
  );
}

/**
 * ヘッダー (data-titlebar) に、広がった後の検索欄 (24rem) を最初から置いても、ほかの内容を
 * 詰めずに済む余裕があるか。ヘッダーの幅から、検索欄を除く内容の長さ (文字は切り詰める前の
 * 長さ) を引いた残りで決めるので、検索欄が広がっているかどうかで結果は変わらない
 * (行ったり来たりしない)。
 *
 * 幅いっぱいに伸びる要素・切り詰める要素 (data-search-fill) は、枠ではなく中身 (文字など) で測る。
 *
 * animate は、今回の変化がサイドバーの開閉の間に起きたとき true (そのときだけ幅を動かす)。
 */
export function useSearchRoom(
  rootRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): { room: boolean; animate: boolean } {
  const [state, setState] = useState({ room: false, animate: false });
  // 描く前に測る (最初の表示で広がる動きを見せない)。
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = root?.closest<HTMLElement>("[data-titlebar]");
    if (!enabled || !root || !bar) {
      setState({ room: false, animate: false });
      return;
    }
    let first = true;
    const measure = () => {
      const room = hasRoomForWideSearch(root, bar);
      // 最初の表示と、サイドバーの開閉以外で変わるときは動かさない。
      const animate =
        !first && document.documentElement.dataset.transition === "sidebar";
      first = false;
      setState((current) =>
        current.room === room ? current : { room, animate },
      );
    };
    measure();
    let frame = 0;
    const schedule = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    };
    // 大きさの変化は、サイドバーの動きと同じ描画までに反映する。
    const resize =
      typeof ResizeObserver === "undefined"
        ? null
        : new ResizeObserver(measure);
    resize?.observe(bar);
    resize?.observe(root);
    // 題名の変化やボタンの増減など、ヘッダーの大きさが変わらない変化も拾う。
    const mutation = new MutationObserver(schedule);
    mutation.observe(bar, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "style", "hidden"],
    });
    // フォントの読み込み後は文字の幅が変わる。
    void document.fonts?.ready.then(schedule);
    return () => {
      cancelAnimationFrame(frame);
      resize?.disconnect();
      mutation.disconnect();
    };
  }, [rootRef, enabled]);
  // サイドバーの開閉の間は、幅が変わるものすべて (広がった幅への切り替えのほか、置き場所の幅で
  // 決まる虫めがね・通常の幅の切り替えも) 動かす。
  const [moving, setMoving] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const update = () => setMoving(root.dataset.transition === "sidebar");
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, {
      attributes: true,
      attributeFilter: ["data-transition"],
    });
    return () => observer.disconnect();
  }, []);
  // 動かし終わったら戻す (あとの別の変化を動かさない)。
  useEffect(() => {
    if (!state.animate) return;
    const timer = setTimeout(
      () => setState((current) => ({ ...current, animate: false })),
      400,
    );
    return () => clearTimeout(timer);
  }, [state]);
  return { room: state.room, animate: state.animate || moving };
}

/**
 * 幅いっぱいに伸びる要素の、中身 (文字と、子の無い要素) だけが占める範囲。
 * 伸びる枠そのものや、枠いっぱいに広がる block の子は含めない。
 */
function contentRect(element: HTMLElement): DOMRect | null {
  const range = document.createRange();
  let left = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  const add = (rect: DOMRect) => {
    if (rect.width === 0 && rect.height === 0) return;
    left = Math.min(left, rect.left);
    right = Math.max(right, rect.right);
  };
  const walker = document.createTreeWalker(
    element,
    NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT,
  );
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.nodeType === Node.TEXT_NODE) {
      if (!node.textContent?.trim()) continue;
      range.selectNodeContents(node);
      add(range.getBoundingClientRect());
    } else if (!(node as Element).firstChild) {
      add((node as Element).getBoundingClientRect());
    }
  }
  if (right === Number.NEGATIVE_INFINITY) return null;
  return new DOMRect(left, 0, right - left, 1);
}

function hasRoomForWideSearch(root: HTMLElement, bar: HTMLElement): boolean {
  if (root.getBoundingClientRect().width === 0) return false;
  // ヘッダーの中身 (検索欄を除く) が占める横の範囲を集める。
  const spans: [number, number][] = [];
  for (const element of bar.querySelectorAll<HTMLElement>("*")) {
    if (root.contains(element) || element.contains(root)) continue;
    let rect: DOMRect | null;
    if (element.hasAttribute("data-search-fill")) {
      rect = contentRect(element);
    } else if (element.closest("[data-search-fill]")) {
      // 伸びる要素の中身は、その要素のところでまとめて測る。
      continue;
    } else {
      rect = element.getBoundingClientRect();
    }
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    spans.push([rect.left, rect.right]);
  }
  // 近い範囲 (内容の間の普通の隙間) をひとまとまりにして、占める長さを足す。
  spans.sort((x, y) => x[0] - y[0]);
  let used = 0;
  let groups = 0;
  let start = 0;
  let end = Number.NEGATIVE_INFINITY;
  for (const [left, right] of spans) {
    if (left - end > SEARCH_GAP_PX) {
      if (groups > 0) used += end - start;
      groups++;
      start = left;
    }
    end = Math.max(end, right);
  }
  if (groups > 0) used += end - start;
  // まとまりと検索欄の間の隙間 (8px ずつ)。
  used += groups * 8;
  const style = getComputedStyle(bar);
  let width =
    bar.clientWidth -
    (Number.parseFloat(style.paddingLeft) || 0) -
    (Number.parseFloat(style.paddingRight) || 0);
  // サイドバーの開閉の間は、右側の幅を少しずつ変えている (globals.css)。開閉が終わったあとの
  // 幅で決めるため、その間だけ変えている分 (左の線の太さと、開くときの余白) を足し戻す。
  // ヘッダーが右側の右端にそろっているとき (幅が右側に付いてくるとき) だけ足す。
  const main = bar.closest<HTMLElement>("[data-sidebar-resize]");
  if (
    main &&
    document.documentElement.dataset.transition === "sidebar" &&
    Math.abs(
      bar.getBoundingClientRect().right - main.getBoundingClientRect().right,
    ) < 1
  ) {
    const mainStyle = getComputedStyle(main);
    width +=
      (Number.parseFloat(mainStyle.borderLeftWidth) || 0) +
      (Number.parseFloat(mainStyle.marginLeft) || 0);
  }
  return width - used >= SEARCH_WIDE_PX + SEARCH_GAP_PX;
}

/** 欄の枠 (虫めがね・入力・クリアのボタンを並べる)。 */
export function searchFrameClass(screen: boolean): string {
  return cn(
    "flex min-w-0 flex-1 cursor-text items-center",
    screen
      ? "h-10 gap-1.5"
      : "h-8 gap-1.5 overflow-hidden rounded-md border border-input bg-muted/40 pr-1 pl-2 transition-colors focus-within:border-ring focus-within:bg-background focus-within:ring-3 focus-within:ring-ring/50 dark:bg-input/30",
  );
}

/** 虫めがねだけの狭い表示で、広げている間だけ出す部品に付ける指定。 */
export const SEARCH_EXPANDED_ONLY =
  "hidden group-focus-within/search:inline-flex group-data-[room]/search:inline-flex @3xl/pane:inline-flex";

/** スマホの検索画面の左端の「←」。 */
export function SearchBackButton({ onClick }: { onClick?: () => void }) {
  return (
    <Button
      variant="ghost"
      size="icon-sm"
      aria-label="検索を閉じる"
      onClick={onClick}
      className="-ml-2 shrink-0 pointer-coarse:-ml-2.5"
    >
      <ArrowLeftIcon />
    </Button>
  );
}

/** popup の欄の左の虫めがね。 */
export function SearchFieldIcon() {
  return (
    <SearchIcon
      className="pointer-events-none size-4 shrink-0 text-muted-foreground"
      aria-hidden="true"
    />
  );
}

/** 入力欄の文字。スマホは iOS が 16px 未満の欄で画面を拡大してしまうので、text-base。 */
export function searchInputClass(screen: boolean): string {
  return cn(
    "h-full w-full flex-1 bg-transparent outline-none placeholder:text-muted-foreground",
    screen ? "min-w-24 text-base" : "min-w-20 text-sm",
  );
}

/**
 * 語を入れて Enter で探す、簡単な検索欄 (候補や条件のチップは無い)。見た目と動きは
 * Mail の検索欄と同じ: Esc で入力を消し、空なら欄を抜ける (screen では閉じる)。
 */
export function SearchField({
  variant,
  value,
  onChange,
  onSubmit,
  onClose,
  placeholder,
  label,
  inputId,
  autoFocus,
  className,
}: {
  variant: SearchFieldVariant;
  value: string;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  /** screen の「←」と、空の欄での Esc。 */
  onClose?: () => void;
  placeholder: string;
  /** 読み上げ用の名前。 */
  label: string;
  /** 入力欄の id (ショートカットキーで移るときに使う)。 */
  inputId?: string;
  autoFocus?: boolean;
  className?: string;
}) {
  const screen = variant === "screen";
  const inputRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const { room, animate } = useSearchRoom(rootRef, !screen);
  return (
    <search
      ref={rootRef}
      className={searchRootClass(screen, className, room, animate)}
    >
      <form
        data-room={room ? "" : undefined}
        className={searchWrapperClass(screen, room)}
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit(value);
        }}
      >
        {screen && <SearchBackButton onClick={onClose} />}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 欄の余白を押しても入力できるようにするだけ */}
        <div
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest("button, input")) return;
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className={searchFrameClass(screen)}
        >
          {!screen && <SearchFieldIcon />}
          <input
            ref={inputRef}
            id={inputId}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            // biome-ignore lint/a11y/noAutofocus: スマホの検索画面を開いたら、すぐ入力できるようにする (Mail と同じ)
            autoFocus={autoFocus}
            aria-label={label}
            placeholder={placeholder}
            value={value}
            onChange={(event) => onChange(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Escape") return;
              event.preventDefault();
              if (value) onChange("");
              else if (screen) onClose?.();
              else event.currentTarget.blur();
            }}
            className={searchInputClass(screen)}
          />
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="入力をクリア"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                onChange("");
                inputRef.current?.focus();
              }}
              className={cn(
                "ml-auto shrink-0",
                !screen && SEARCH_EXPANDED_ONLY,
              )}
            >
              <XIcon />
            </Button>
          )}
        </div>
      </form>
    </search>
  );
}
