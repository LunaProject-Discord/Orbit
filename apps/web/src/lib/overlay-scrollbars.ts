import { parseCssLength } from "@/lib/desktop/title-bar-height";
import { SCROLLBAR_HIDE_DELAY } from "@/lib/scrollbar-hover";

/**
 * 内容の上に重ねて表示するスクロールバー。
 *
 * ブラウザーのスクロールバーは幅を取り、内容をその分だけ狭めてしまう (重ねる指定は無くなった)。
 * そこで、ブラウザーのバーは CSS で隠し、代わりのバーを画面に固定した要素として描く。
 * スクロールする要素には手を加えず (包んだり子を足したりしない)、位置と大きさを読むだけなので、
 * 一覧の仮想化や入力欄などとぶつからない。
 *
 * ダイアログやメニューの中は対象にしない (外側を押したと判定されて閉じてしまうため)。
 * そこではブラウザーのバーを、これまでどおり細く表示する (globals.css)。
 */

/** この中のスクロール領域は、ブラウザーのバーのままにする。globals.css の指定と揃える。 */
const NATIVE_SCOPE =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** html に付ける目印。付いている間だけ、globals.css がブラウザーのバーを隠す。 */
const ENABLED_ATTRIBUTE = "data-overlay-scrollbars";

/**
 * バーをわざと隠すスクロール領域 (検索欄のチップの並び、折りたたんだサイドバーの帯など) に付ける属性。
 * globals.css がブラウザーのバーを隠し、重ねるバーも出さない。
 *
 * 計算済みスタイルの scrollbar-width では見分けられない。重ねるバーが有効な間は、
 * ブラウザーのバーを隠すために globals.css がすべてのスクロール領域を none にしているため。
 */
export const SCROLLBAR_HIDDEN_ATTRIBUTE = "data-scrollbar-hidden";

const BAR_CLASS = "overlay-scrollbar";

/** バーの両端に空ける余白と、つまみの最小の長さ (px)。 */
const TRACK_INSET = 2;
const MIN_THUMB = 36;

/** 中身の大きさが変わったことに気づくための、見直しの間隔 (ミリ秒)。 */
const REFRESH_INTERVAL = 300;

export type ThumbMetrics = {
  /** つまみの長さ (px)。 */
  size: number;
  /** バーの端からつまみまでの距離 (px)。 */
  start: number;
  /** つまみを 1px 動かしたときに、中身が動く量 (px)。 */
  ratio: number;
};

/**
 * つまみの長さと位置。スクロールする必要が無ければ null。
 * viewport は見えている範囲、content は中身全体、offset はスクロール位置、track はバーの長さ。
 */
export function thumbMetrics(
  viewport: number,
  content: number,
  offset: number,
  track: number,
  minSize = MIN_THUMB,
): ThumbMetrics | null {
  const max = content - viewport;
  if (max <= 1 || viewport <= 0) return null;
  const size = Math.max(Math.min(minSize, track), (track * viewport) / content);
  const travel = track - size;
  if (travel <= 0) return null;
  const position = Math.min(1, Math.max(0, offset / max));
  return { size, start: travel * position, ratio: max / travel };
}

/**
 * デスクトップ版で、右上のキャプションボタンや上部の行 (タイトルバーを兼ねる) が占める高さ (px)。
 * 縦のバーはこの下から始め、タイトルバーの横にバーがかからないようにする。ブラウザーとスマホアプリでは 0。
 */
function captionHeight(): number {
  const root = document.documentElement;
  if (!root.hasAttribute("data-desktop")) return 0;
  const style = getComputedStyle(root);
  return parseCssLength(
    style.getPropertyValue("--desktop-caption-height"),
    Number.parseFloat(style.fontSize) || 16,
  );
}

/**
 * スクロール領域の上端・下端に sticky で留めた枠 (作成画面の見出しとツールバーなど) に付ける属性。
 * 値は "top" か "bottom"。縦のバーは、この枠の分を除いて、その内側だけに出す。
 */
export const SCROLLBAR_CLIP_ATTRIBUTE = "data-scrollbar-clip";

/** container の上端・下端で、sticky の枠 (SCROLLBAR_CLIP_ATTRIBUTE) が覆っている高さ (px)。 */
function stickyClip(container: HTMLElement): { top: number; bottom: number } {
  const rect = container.getBoundingClientRect();
  let top = 0;
  let bottom = 0;
  for (const child of container.children) {
    const side = child.getAttribute(SCROLLBAR_CLIP_ATTRIBUTE);
    if (!side) continue;
    const box = child.getBoundingClientRect();
    if (side === "top") top = Math.max(top, box.bottom - rect.top);
    else if (side === "bottom")
      bottom = Math.max(bottom, rect.bottom - box.top);
  }
  return { top: Math.max(0, top), bottom: Math.max(0, bottom) };
}

/** CSS の px の値を、画面の画素 (拡大率 ratio) の境目に合わせる。 */
export function snapToPixel(value: number, ratio: number): number {
  return Math.round(value * ratio) / ratio;
}

type Axis = "x" | "y";

type Bar = {
  element: HTMLDivElement;
  thumb: HTMLDivElement;
  container: HTMLElement;
  axis: Axis;
  metrics: ThumbMetrics | null;
};

const owners = new WeakMap<Element, HTMLElement>();

/** 重ねて表示しているバー (またはそのつまみ) が、どの要素のものか。バーでなければ null。 */
export function overlayScrollbarOwner(
  target: EventTarget | null,
): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const bar = target.closest(`.${BAR_CLASS}`);
  return (bar && owners.get(bar)) ?? null;
}

/** いまカーソルが乗っているバーの持ち主。乗っていなければ null。 */
export function hoveredOverlayScrollbarOwner(): HTMLElement | null {
  return overlayScrollbarOwner(document.querySelector(`.${BAR_CLASS}:hover`));
}

function scrollsOn(style: CSSStyleDeclaration, axis: Axis): boolean {
  const value = axis === "y" ? style.overflowY : style.overflowX;
  return value === "auto" || value === "scroll";
}

/** 重ねるバーの対象になる要素か。ページ全体と、ダイアログやメニューの中は対象外。 */
export function isScroller(element: Element): element is HTMLElement {
  if (!(element instanceof HTMLElement)) return false;
  if (element === document.documentElement || element === document.body) {
    return false;
  }
  const style = getComputedStyle(element);
  if (!scrollsOn(style, "x") && !scrollsOn(style, "y")) return false;
  if (element.hasAttribute(SCROLLBAR_HIDDEN_ATTRIBUTE)) return false;
  return element.closest(NATIVE_SCOPE) === null;
}

/** target とその祖先のうち、重ねるバーの対象になるスクロール領域 (入れ子ならすべて)。 */
function scrollersAt(target: EventTarget | null): Set<HTMLElement> {
  // バーの上にいる間は、そのバーの持ち主の中にいるものとして扱う。
  let node: Element | null =
    overlayScrollbarOwner(target) ??
    (target instanceof Element ? target : null);
  const found = new Set<HTMLElement>();
  for (; node; node = node.parentElement) {
    if (isScroller(node)) found.add(node);
  }
  return found;
}

/**
 * 重ねて表示するスクロールバーを有効にする。戻り値を呼ぶと元に戻る。
 * パソコンだけが対象 (スマホやタブレットは OS のバーのまま。呼ぶ側の ScrollbarHover が決める)。
 */
export function installOverlayScrollbars(): () => void {
  const root = document.documentElement;
  root.setAttribute(ENABLED_ATTRIBUTE, "");

  const bars = new Map<HTMLElement, Partial<Record<Axis, Bar>>>();
  /** カーソルの下にあるスクロール領域 (入れ子ならすべて)。 */
  let hovered = new Set<HTMLElement>();
  /** スクロール中の領域と、隠し始めるまでのタイマー。 */
  const scrolling = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  let drag: { bar: Bar; pointer: number; from: number; origin: number } | null =
    null;

  const createBar = (container: HTMLElement, axis: Axis): Bar => {
    const element = document.createElement("div");
    element.className = BAR_CLASS;
    element.dataset.axis = axis;
    element.setAttribute("aria-hidden", "true");
    const thumb = document.createElement("div");
    element.append(thumb);
    owners.set(element, container);
    const bar: Bar = { element, thumb, container, axis, metrics: null };
    element.addEventListener("pointerdown", (event) => onBarDown(event, bar));
    element.addEventListener("pointermove", (event) => onBarMove(event));
    element.addEventListener("pointerup", (event) => onBarUp(event));
    element.addEventListener("pointercancel", (event) => onBarUp(event));
    // バーの上でホイールを回したときも、下の領域をスクロールする。
    element.addEventListener(
      "wheel",
      (event) => {
        const unit =
          event.deltaMode === WheelEvent.DOM_DELTA_LINE
            ? 16
            : event.deltaMode === WheelEvent.DOM_DELTA_PAGE
              ? container.clientHeight
              : 1;
        container.scrollBy(event.deltaX * unit, event.deltaY * unit);
      },
      { passive: true },
    );
    document.body.append(element);
    return bar;
  };

  const scrollPosition = (bar: Bar) =>
    bar.axis === "y" ? bar.container.scrollTop : bar.container.scrollLeft;
  const scrollTo = (bar: Bar, value: number) => {
    if (bar.axis === "y") bar.container.scrollTop = value;
    else bar.container.scrollLeft = value;
  };
  const along = (event: PointerEvent, axis: Axis) =>
    axis === "y" ? event.clientY : event.clientX;

  function onBarDown(event: PointerEvent, bar: Bar) {
    if (event.button !== 0 || !bar.metrics) return;
    // 文字の選択や、入力欄からのフォーカスの移動を起こさない。
    event.preventDefault();
    if (event.target !== bar.thumb) {
      // つまみの外 (溝) を押したら、その方向へ 1 画面分だけ進める。
      const rect = bar.thumb.getBoundingClientRect();
      const before =
        along(event, bar.axis) < (bar.axis === "y" ? rect.top : rect.left);
      const page =
        (bar.axis === "y"
          ? bar.container.clientHeight
          : bar.container.clientWidth) * 0.9;
      scrollTo(bar, scrollPosition(bar) + (before ? -page : page));
      return;
    }
    bar.element.setPointerCapture(event.pointerId);
    bar.element.dataset.dragging = "";
    drag = {
      bar,
      pointer: event.pointerId,
      from: along(event, bar.axis),
      origin: scrollPosition(bar),
    };
  }
  function onBarMove(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId || !drag.bar.metrics) return;
    const moved = along(event, drag.bar.axis) - drag.from;
    scrollTo(drag.bar, drag.origin + moved * drag.bar.metrics.ratio);
  }
  function onBarUp(event: PointerEvent) {
    if (!drag || drag.pointer !== event.pointerId) return;
    delete drag.bar.element.dataset.dragging;
    drag = null;
    update();
  }

  /** バーの場所が、ほかの要素 (重なったサイドバーやダイアログ) に隠れていないか。 */
  const exposed = (bar: Bar, x: number, y: number) => {
    const below = document
      .elementsFromPoint(x, y)
      .find((element) => element.closest(`.${BAR_CLASS}`) === null);
    return below !== undefined && bar.container.contains(below);
  };

  const place = (container: HTMLElement, axis: Axis, wanted: boolean) => {
    const entry = bars.get(container) ?? {};
    let bar = entry[axis];
    const vertical = axis === "y";
    const viewport = vertical ? container.clientHeight : container.clientWidth;
    // 縦のバーは、タイトルバーや sticky の枠 (見出し・ツールバー) にかかる分を除く。
    let clip = 0;
    let clipEnd = 0;
    if (vertical) {
      const sticky = stickyClip(container);
      clip = Math.max(
        sticky.top,
        captionHeight() - container.getBoundingClientRect().top,
        0,
      );
      clipEnd = sticky.bottom;
      const limit = viewport / 2;
      clip = Math.min(clip, limit);
      clipEnd = Math.min(clipEnd, limit);
    }
    const metrics =
      wanted && scrollsOn(getComputedStyle(container), axis)
        ? thumbMetrics(
            viewport,
            vertical ? container.scrollHeight : container.scrollWidth,
            vertical ? container.scrollTop : container.scrollLeft,
            viewport - clip - clipEnd - TRACK_INSET * 2,
          )
        : null;
    if (!metrics) {
      if (bar && drag?.bar !== bar) delete bar.element.dataset.visible;
      return;
    }
    if (!bar) {
      bar = createBar(container, axis);
      entry[axis] = bar;
      bars.set(container, entry);
    }
    bar.metrics = metrics;
    const rect = container.getBoundingClientRect();
    const left = rect.left + container.clientLeft;
    const top = rect.top + container.clientTop;
    const style = bar.element.style;
    const thumb = bar.thumb.style;
    // 位置と長さは画面の画素に合わせる。画素の途中にかかると、つまみの丸い端だけがぼやけて
    // ずれて見え、形がいびつになる (拡大率が 125% などのとき)。太さは globals.css が合わせる。
    const ratio = window.devicePixelRatio || 1;
    const px = (value: number) => `${snapToPixel(value, ratio)}px`;
    style.setProperty("--device-px", `${1 / ratio}px`);
    if (vertical) {
      style.left = px(left + container.clientWidth);
      style.top = px(top + clip);
      style.height = px(viewport - clip - clipEnd);
      thumb.height = px(metrics.size);
      thumb.transform = `translateY(${px(TRACK_INSET + metrics.start)})`;
    } else {
      style.left = px(left);
      style.top = px(top + container.clientHeight);
      style.width = px(viewport);
      thumb.width = px(metrics.size);
      thumb.transform = `translateX(${px(TRACK_INSET + metrics.start)})`;
    }
    // カーソルの下にある領域は手前にあると分かっている。スクロールだけで出すときは、
    // 上にほかの要素が重なっていないかを確かめる。
    const visible =
      hovered.has(container) ||
      drag?.bar === bar ||
      (vertical
        ? exposed(
            bar,
            left + container.clientWidth - 6,
            top + clip + TRACK_INSET + metrics.start + metrics.size / 2,
          )
        : exposed(
            bar,
            left + TRACK_INSET + metrics.start + metrics.size / 2,
            top + container.clientHeight - 6,
          ));
    if (visible) bar.element.dataset.visible = "";
    else delete bar.element.dataset.visible;
  };

  function update() {
    // カーソルを動かさないまま、その下のスクロール領域が作り直された (フォルダや表示の切り替えなど)。
    // pointerover は次にカーソルが要素をまたぐまで来ないので、最後の位置から調べ直す。
    if (pointer && [...hovered].some((container) => !container.isConnected)) {
      hovered = scrollersAt(document.elementFromPoint(pointer.x, pointer.y));
    }
    const active = new Set<HTMLElement>([...hovered, ...scrolling.keys()]);
    if (drag) active.add(drag.bar.container);
    for (const container of new Set([...active, ...bars.keys()])) {
      if (!container.isConnected) {
        const entry = bars.get(container);
        entry?.x?.element.remove();
        entry?.y?.element.remove();
        bars.delete(container);
        hovered.delete(container);
        continue;
      }
      const wanted = active.has(container);
      place(container, "y", wanted);
      place(container, "x", wanted);
    }
  }

  /**
   * カーソルの下の要素が変わったら、次の描画の前にまとめて調べる。
   * 調べるにはスタイルの計算が要るので、要素をまたぐたびに (一覧の行を押した直後なども) 行うと重い。
   */
  let overTarget: EventTarget | null = null;
  let overFrame = 0;
  /** 最後にカーソルがあった位置。ページの外へ出たら null。 */
  let pointer: { x: number; y: number } | null = null;
  const onPointerOver = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
    overTarget = event.target;
    if (overFrame) return;
    overFrame = requestAnimationFrame(() => {
      overFrame = 0;
      const target = overTarget;
      overTarget = null;
      hovered = scrollersAt(target);
      update();
    });
  };
  const onPointerMove = (event: PointerEvent) => {
    if (event.pointerType === "touch") return;
    pointer = { x: event.clientX, y: event.clientY };
  };
  const onPointerLeave = () => {
    cancelAnimationFrame(overFrame);
    overFrame = 0;
    overTarget = null;
    pointer = null;
    hovered = new Set();
    update();
  };
  const onScroll = (event: Event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (!bars.has(target) && !isScroller(target)) return;
    const timer = scrolling.get(target);
    if (timer) clearTimeout(timer);
    scrolling.set(
      target,
      setTimeout(() => {
        scrolling.delete(target);
        update();
      }, SCROLLBAR_HIDE_DELAY),
    );
    update();
  };

  // scroll は親へ伝わらないので、伝わる前 (capture) に受け取る。
  document.addEventListener("scroll", onScroll, {
    capture: true,
    passive: true,
  });
  document.addEventListener("pointerover", onPointerOver, { passive: true });
  document.addEventListener("pointermove", onPointerMove, { passive: true });
  root.addEventListener("pointerleave", onPointerLeave);
  window.addEventListener("resize", update);
  const interval = setInterval(() => {
    if (hovered.size > 0 || scrolling.size > 0 || bars.size > 0) update();
  }, REFRESH_INTERVAL);

  return () => {
    clearInterval(interval);
    cancelAnimationFrame(overFrame);
    document.removeEventListener("scroll", onScroll, { capture: true });
    document.removeEventListener("pointerover", onPointerOver);
    document.removeEventListener("pointermove", onPointerMove);
    root.removeEventListener("pointerleave", onPointerLeave);
    window.removeEventListener("resize", update);
    for (const timer of scrolling.values()) clearTimeout(timer);
    for (const entry of bars.values()) {
      entry.x?.element.remove();
      entry.y?.element.remove();
    }
    bars.clear();
    root.removeAttribute(ENABLED_ATTRIBUTE);
  };
}
