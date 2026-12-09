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
import { keepEdgeArrowKey } from "@/lib/edge-arrow-key";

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
    // 余裕があるときは、広がった幅 (24rem。style の width) で最初から置く。
    !screen &&
      (room
        ? "relative h-8 shrink-0"
        : "relative h-8 w-8 shrink-0 @3xl/pane:w-44"),
    // サイドバーの開閉で幅が変わるときだけ、サイドバーと同じ時間と緩急で動かす (globals.css)。
    animate &&
      "transition-[width] duration-300 ease-[cubic-bezier(0.4,0,0.2,1)]",
    className,
  );
}

/** 広がった後の検索欄の幅 (px。24rem。rem は 16px で数える)。 */
const SEARCH_WIDE_PX = 384;
/** 検索欄を広げたあとに残す空き (px)。 */
const SEARCH_SLACK_PX = 8;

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
 * ヘッダー (data-titlebar) に、ほかの内容を詰めずに広がった幅 (24rem) の検索欄を置けるとき、
 * その幅 (px) を返す。置けないときは null (通常の表示。半端な長さにはしない)。
 * ヘッダーの幅から、検索欄を除く内容の長さ (文字は切り詰める前の長さ) を引いた残りで決める
 * ので、検索欄の今の幅で結果は変わらない (行ったり来たりしない)。
 *
 * 幅いっぱいに伸びる要素・切り詰める要素 (data-search-fill) は、枠ではなく中身 (文字など) で測る。
 *
 * animate は、今回の変化がサイドバーの開閉の間に起きたとき true (そのときだけ幅を動かす)。
 */
export function useSearchRoom(
  rootRef: RefObject<HTMLElement | null>,
  enabled: boolean,
): { width: number | null; animate: boolean } {
  const [state, setState] = useState<{
    width: number | null;
    animate: boolean;
  }>({ width: null, animate: false });
  // 描く前に測る (最初の表示で広がる動きを見せない)。
  useLayoutEffect(() => {
    const root = rootRef.current;
    const bar = root?.closest<HTMLElement>("[data-titlebar]");
    if (!enabled || !root || !bar) {
      setState({ width: null, animate: false });
      return;
    }
    let first = true;
    const measure = () => {
      const width = searchWidthFor(root, bar);
      // 最初の表示と、サイドバーの開閉以外で変わるときは動かさない。
      const animate =
        !first && document.documentElement.dataset.transition === "sidebar";
      first = false;
      setState((current) =>
        current.width === width ? current : { width, animate },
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
  return { width: state.width, animate: state.animate || moving };
}

/**
 * 流れに乗らない物 (メニューを開いたときに Base UI がトリガーの隣へ挿す、フォーカス用の 1px の
 * 要素など)。並びの幅に入れない。数えると、メニューを開いた途端に余裕が足りなくなり、
 * 広がった幅から通常の幅へ縮んでしまう。
 */
function isOutOfFlow(element: Element): boolean {
  const position = getComputedStyle(element).position;
  return position === "fixed" || position === "absolute";
}

/** 中を分けずに、枠ごと 1 つの物として数える要素。 */
const ATOMIC_SELECTOR =
  "button, a, svg, img, input, select, textarea, canvas, video, [role='button']";

/**
 * 幅いっぱいに伸びる要素の、中身 (文字と、ボタンなどの 1 つの物) だけが占める範囲。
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
  const visit = (parent: Node) => {
    for (const node of parent.childNodes) {
      if (node.nodeType === Node.TEXT_NODE) {
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        add(range.getBoundingClientRect());
      } else if (node.nodeType === Node.ELEMENT_NODE) {
        const child = node as Element;
        if (isOutOfFlow(child)) continue;
        if (child.matches(ATOMIC_SELECTOR) || !child.firstChild) {
          add(child.getBoundingClientRect());
        } else {
          visit(child);
        }
      }
    }
  };
  visit(element);
  if (right === Number.NEGATIVE_INFINITY) return null;
  return new DOMRect(left, 0, right - left, 1);
}

function searchWidthFor(root: HTMLElement, bar: HTMLElement): number | null {
  if (root.getBoundingClientRect().width === 0) return null;
  const style = getComputedStyle(bar);
  const gap = Number.parseFloat(style.columnGap) || 0;
  // ヘッダーに横に並ぶ物 (いちばん外側の要素) の幅を足していく。入れ物 (検索欄を含む要素) は
  // 数えず、その中の物を数える。幅いっぱいに伸びる要素・切り詰める要素 (data-search-fill) は、
  // 枠ではなく中身 (文字など) の幅で数える。どれも検索欄の今の幅や詰められた状態に左右されない。
  let used = 0;
  let items = 0;
  let counted: HTMLElement | null = null;
  for (const element of bar.querySelectorAll<HTMLElement>("*")) {
    if (root.contains(element) || element.contains(root)) continue;
    if (counted?.contains(element)) continue;
    if (isOutOfFlow(element)) continue;
    const rect = element.hasAttribute("data-search-fill")
      ? contentRect(element)
      : element.getBoundingClientRect();
    if (!rect || (rect.width === 0 && rect.height === 0)) continue;
    counted = element;
    used += rect.width;
    items++;
  }
  // 物の間の隙間。
  used += items * gap;
  // デスクトップ版のキャプションボタンなどの分に空ける余白 (::before / ::after の枠)。
  for (const pseudo of ["::before", "::after"]) {
    const spacer = getComputedStyle(bar, pseudo);
    if (spacer.content === "none" || spacer.display === "none") continue;
    used += (Number.parseFloat(spacer.width) || 0) + gap;
  }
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
  // 半端な長さにならないよう、広がった幅 (24rem) が置けるときだけ広げる。置けなければ通常の表示。
  return width - used - SEARCH_SLACK_PX >= SEARCH_WIDE_PX
    ? SEARCH_WIDE_PX
    : null;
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
  const { width, animate } = useSearchRoom(rootRef, !screen);
  const room = width !== null;
  return (
    <search
      ref={rootRef}
      className={searchRootClass(screen, className, room, animate)}
      style={width === null ? undefined : { width }}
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
              // 欄の端の ← → は欄の中で止める (Android でフォーカスが外へ移らないように)。
              if (keepEdgeArrowKey(event)) return;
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
