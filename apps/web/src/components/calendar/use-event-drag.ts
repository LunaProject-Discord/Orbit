"use client";

import {
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { Temporal } from "temporal-polyfill";
import type { DisplayItem } from "@/components/calendar/types";
import type { LocalOccurrence } from "@/lib/calendar/dates";
import {
  type DragMode,
  type DragPoint,
  draggedLocal,
  sameTime,
} from "@/lib/calendar/drag";

/** マウスでこれだけ動かしたらドラッグを始める (px)。それまでは押しただけ (クリック)。 */
const MOUSE_SLOP = 4;
/** 長押しのあと、指をこれだけ動かしたらドラッグを始める (px)。 */
const TOUCH_SLOP = 8;
/** 時間の格子の上下の端からこの距離に指があると、格子をスクロールする (px)。 */
const EDGE_SCROLL = 40;
/** 端にあるときの 1 フレームのスクロール量の上限 (px)。 */
const EDGE_SPEED = 12;
/** 指で端をつかんだとみなす範囲の上限 (px)。予定の高さの 1/4 まで。 */
const TOUCH_EDGE = 14;

/** ドラッグ中の予定の、動かした先の日時。 */
export type DragPreview = {
  key: string;
  local: LocalOccurrence;
  /** 日だけを動かしている (月の表示・終日の段)。 */
  dayOnly: boolean;
};

/** 指で動かしているときに、指の横に出す予定の名札。 */
export type DragGhost = { x: number; y: number; item: DisplayItem };

type Gesture = {
  item: DisplayItem;
  mode: DragMode;
  origin: DragPoint;
  startX: number;
  startY: number;
  x: number;
  y: number;
  touch: boolean;
  /** 動かし始めたか (マウスは少し動かしたら、指は長押しのあと少し動かしたら)。 */
  active: boolean;
  /** 指を離したときに出すメニュー (長押しのあと動かさなかったとき)。 */
  openMenu: (() => void) | null;
  /** 指の下で今つかんでいる日。月の表示で色を付ける。 */
  dropDay: HTMLElement | null;
  preview: LocalOccurrence;
  dayOnly: boolean;
};

/** 指 (マウス) の下の日。時間の格子の列 (data-calendar-hour) なら時刻も求める。 */
function pointAt(
  x: number,
  y: number,
): { point: DragPoint; element: HTMLElement } | null {
  for (const element of document.elementsFromPoint(x, y)) {
    const day = element.closest<HTMLElement>("[data-calendar-day]");
    if (!day?.dataset.calendarDay) continue;
    let date: Temporal.PlainDate;
    try {
      date = Temporal.PlainDate.from(day.dataset.calendarDay);
    } catch {
      continue;
    }
    const hour = Number(day.dataset.calendarHour);
    if (!(hour > 0))
      return { point: { day: date, minutes: null }, element: day };
    const rect = day.getBoundingClientRect();
    const minutes = Math.min(1440, Math.max(0, ((y - rect.top) / hour) * 60));
    return { point: { day: date, minutes }, element: day };
  }
  return null;
}

/** 押した所が予定の上下の端か。時間の格子の、時刻付きの予定だけ。 */
function modeAt(
  target: Element,
  itemElement: HTMLElement,
  item: DisplayItem,
  y: number,
  touch: boolean,
): DragMode {
  if (item.local.allDay || !itemElement.closest("[data-calendar-hour]")) {
    return "move";
  }
  if (!touch) {
    const edge = target.closest<HTMLElement>("[data-drag-edge]");
    const value = edge?.dataset.dragEdge;
    return value === "start" || value === "end" ? value : "move";
  }
  const rect = itemElement.getBoundingClientRect();
  const zone = Math.min(TOUCH_EDGE, rect.height / 4);
  if (y - rect.top < zone) return "start";
  if (rect.bottom - y < zone) return "end";
  return "move";
}

/** 直後に来るクリック (押した予定を開くなど) を 1 回だけ止める。 */
function swallowNextClick() {
  const stop = (event: MouseEvent) => {
    event.stopPropagation();
    event.preventDefault();
  };
  window.addEventListener("click", stop, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", stop, true), 400);
}

/**
 * 予定のドラッグ。予定を動かして日時を、時間の格子の予定の上下の端を動かして開始・終了を変える。
 * マウスは押したまま動かす。指は長押しのあと (右クリックのメニューが出る代わりに) 動かす。
 * 長押しのあと動かさずに離したら、いつものメニューを出す。
 *
 * どの表示でも、指の下の日は data-calendar-day、時刻は data-calendar-hour (1 時間の高さ) から
 * 求める。動かしている間は preview に動かした先の日時が入るので、表示は予定をその日時で描く。
 */
export function useEventDrag({
  findItem,
  canMove,
  timeZone,
  onDrop,
}: {
  findItem: (key: string) => DisplayItem | undefined;
  canMove: (item: DisplayItem) => boolean;
  timeZone: string;
  /** 動かした先で離した (日時が変わったときだけ)。 */
  onDrop: (item: DisplayItem, local: LocalOccurrence) => void;
}) {
  const [preview, setPreview] = useState<DragPreview | null>(null);
  /** 長押しでつかんだ・動かしている予定。 */
  const [heldKey, setHeldKey] = useState<string | null>(null);
  const [ghost, setGhost] = useState<DragGhost | null>(null);
  const gesture = useRef<Gesture | null>(null);
  /** 触れている指 (長押しのメニューを出す代わりにつかむため)。 */
  const touchStart = useRef<{
    target: Element;
    x: number;
    y: number;
  } | null>(null);
  const cleanup = useRef<(() => void) | null>(null);
  const latest = useRef({ findItem, canMove, timeZone, onDrop });
  latest.current = { findItem, canMove, timeZone, onDrop };

  useEffect(() => () => cleanup.current?.(), []);

  const markDropDay = (element: HTMLElement | null) => {
    const current = gesture.current;
    if (!current || current.dropDay === element) return;
    if (current.dropDay) delete current.dropDay.dataset.dropTarget;
    current.dropDay = element;
    if (element) element.dataset.dropTarget = "";
  };

  const update = () => {
    const current = gesture.current;
    if (!current?.active) return;
    const found = pointAt(current.x, current.y);
    if (!found) return;
    const next = draggedLocal(
      current.item.local,
      current.mode,
      current.origin,
      found.point,
      latest.current.timeZone,
    );
    const dayOnly = found.point.minutes === null || current.item.local.allDay;
    markDropDay(found.point.minutes === null ? found.element : null);
    if (current.touch && found.point.minutes === null) {
      setGhost({ x: current.x, y: current.y, item: current.item });
    } else {
      setGhost(null);
    }
    if (sameTime(next, current.preview) && current.dayOnly === dayOnly) return;
    current.preview = next;
    current.dayOnly = dayOnly;
    setPreview({ key: current.item.key, local: next, dayOnly });
  };

  /** 時間の格子の上下の端に指があれば、格子をスクロールする。 */
  const startEdgeScroll = () => {
    let frame = 0;
    const step = () => {
      frame = requestAnimationFrame(step);
      const current = gesture.current;
      if (!current?.active) return;
      const scroller = document
        .elementFromPoint(current.x, current.y)
        ?.closest<HTMLElement>("[data-calendar-scroll]");
      if (!scroller) return;
      const rect = scroller.getBoundingClientRect();
      let delta = 0;
      if (current.y < rect.top + EDGE_SCROLL) {
        delta =
          -EDGE_SPEED *
          Math.min(1, (rect.top + EDGE_SCROLL - current.y) / EDGE_SCROLL);
      } else if (current.y > rect.bottom - EDGE_SCROLL) {
        delta =
          EDGE_SPEED *
          Math.min(1, (current.y - (rect.bottom - EDGE_SCROLL)) / EDGE_SCROLL);
      }
      if (delta === 0) return;
      const before = scroller.scrollTop;
      scroller.scrollTop = before + delta;
      if (scroller.scrollTop !== before) update();
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  };

  const finish = (drop: boolean) => {
    const current = gesture.current;
    cleanup.current?.();
    cleanup.current = null;
    markDropDay(null);
    gesture.current = null;
    document.documentElement.style.cursor = "";
    setHeldKey(null);
    setGhost(null);
    setPreview(null);
    if (!current) return;
    if (!current.active) {
      // 長押しのあと動かさずに離した: いつものメニュー。
      if (current.openMenu) {
        swallowNextClick();
        current.openMenu();
      }
      return;
    }
    swallowNextClick();
    if (drop && !sameTime(current.preview, current.item.local)) {
      latest.current.onDrop(current.item, current.preview);
    }
  };

  const begin = (
    item: DisplayItem,
    target: Element,
    itemElement: HTMLElement,
    x: number,
    y: number,
    touch: boolean,
    openMenu: (() => void) | null,
  ): boolean => {
    const found = pointAt(x, y);
    if (!found) return false;
    gesture.current = {
      item,
      mode: modeAt(target, itemElement, item, y, touch),
      origin: found.point,
      startX: x,
      startY: y,
      x,
      y,
      touch,
      active: false,
      openMenu,
      dropDay: null,
      preview: item.local,
      dayOnly: false,
    };
    return true;
  };

  const move = (x: number, y: number, slop: number) => {
    const current = gesture.current;
    if (!current) return;
    current.x = x;
    current.y = y;
    if (
      !current.active &&
      Math.hypot(x - current.startX, y - current.startY) >= slop
    ) {
      current.active = true;
      setHeldKey(current.item.key);
      // マウスで動かしている間は、どこにあってもつかんでいる形のカーソルにする。
      if (!current.touch) {
        document.documentElement.style.cursor =
          current.mode === "move" ? "grabbing" : "ns-resize";
      }
    }
    update();
  };

  /** マウス: 予定を押したまま動かす。 */
  const onPointerDownCapture = (event: ReactPointerEvent) => {
    if (event.pointerType === "touch" || event.button !== 0) return;
    if (gesture.current) return;
    const target = event.target as Element;
    const itemElement = target.closest<HTMLElement>("[data-calendar-item]");
    const item = itemElement
      ? latest.current.findItem(itemElement.dataset.calendarItem ?? "")
      : undefined;
    if (!item || !itemElement || !latest.current.canMove(item)) return;
    if (
      !begin(
        item,
        target,
        itemElement,
        event.clientX,
        event.clientY,
        false,
        null,
      )
    ) {
      return;
    }
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== event.pointerId) return;
      move(moveEvent.clientX, moveEvent.clientY, MOUSE_SLOP);
      if (gesture.current?.active) moveEvent.preventDefault();
    };
    const onUp = (upEvent: PointerEvent) => {
      if (upEvent.pointerId !== event.pointerId) return;
      finish(true);
    };
    const onCancel = () => finish(false);
    const onKey = (keyEvent: KeyboardEvent) => {
      if (keyEvent.key === "Escape" && gesture.current?.active) {
        keyEvent.preventDefault();
        finish(false);
      }
    };
    const stopScroll = startEdgeScroll();
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    cleanup.current = () => {
      stopScroll();
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
    };
  };

  /** 指: 触れた場所を覚えておく (長押しでつかむときに使う)。 */
  const onTouchStartCapture = (event: ReactTouchEvent) => {
    const touch = event.touches[0];
    if (event.touches.length !== 1 || !touch) {
      touchStart.current = null;
      return;
    }
    touchStart.current = {
      target: event.target as Element,
      x: touch.clientX,
      y: touch.clientY,
    };
  };
  const onTouchEndCapture = (event: ReactTouchEvent) => {
    if (event.touches.length === 0 && !gesture.current)
      touchStart.current = null;
  };

  /**
   * 長押しで右クリックのメニューが開こうとした。動かせる予定なら、メニューの代わりにつかんで
   * true を返す (離すまで動かさなければ openMenu でメニューを出す)。
   */
  const hold = (item: DisplayItem, openMenu: () => void): boolean => {
    const start = touchStart.current;
    if (!start || gesture.current || !latest.current.canMove(item))
      return false;
    const itemElement = start.target.closest<HTMLElement>(
      "[data-calendar-item]",
    );
    if (!itemElement) return false;
    if (
      !begin(item, start.target, itemElement, start.x, start.y, true, openMenu)
    ) {
      return false;
    }
    setHeldKey(item.key);
    navigator.vibrate?.(10);
    // 指で触れた要素で受け取る (動かした予定の要素が描き直されて外れても、触れた要素には届く)。
    // 先へは伝えない (期間のスワイプや、格子のスクロールにしない)。
    const node = start.target;
    const onMove = (moveEvent: Event) => {
      const touchEvent = moveEvent as TouchEvent;
      const touch = touchEvent.touches[0];
      if (!touch) return;
      moveEvent.stopPropagation();
      if (moveEvent.cancelable) moveEvent.preventDefault();
      move(touch.clientX, touch.clientY, TOUCH_SLOP);
    };
    const onEnd = (endEvent: Event) => {
      endEvent.stopPropagation();
      touchStart.current = null;
      finish(true);
    };
    const onCancel = (cancelEvent: Event) => {
      cancelEvent.stopPropagation();
      touchStart.current = null;
      finish(false);
    };
    const stopScroll = startEdgeScroll();
    node.addEventListener("touchmove", onMove, { passive: false });
    node.addEventListener("touchend", onEnd);
    node.addEventListener("touchcancel", onCancel);
    cleanup.current = () => {
      stopScroll();
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
      node.removeEventListener("touchcancel", onCancel);
    };
    return true;
  };

  return {
    preview,
    heldKey,
    ghost,
    hold,
    rootProps: {
      onPointerDownCapture,
      onTouchStartCapture,
      onTouchEndCapture,
    },
  };
}
