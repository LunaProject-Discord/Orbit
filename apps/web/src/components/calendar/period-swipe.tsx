"use client";

import { cn } from "cn";
import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";
import { startsDrawerOpen } from "@/lib/drawer-swipe";
import {
  insideSidewaysScroller,
  insideTextField,
  shouldCommit,
  swipeAxis,
} from "@/lib/swipe";

/** 指を離したあと、元の位置へ戻る / 画面の外へ出るまでの時間 (ms)。 */
const SETTLE_MS = 180;
/** 画面の右端から始めた横の動きは、端末の「戻る」などの操作に任せる (px)。 */
const EDGE_PX = 20;

function motionOff(): boolean {
  return (
    document.documentElement.dataset.motion === "off" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 指でずらして前後の期間へ移る枠。axis が "x" なら横 (左へ払うと次、右へ払うと前)、
 * "y" なら縦 (上へ払うと次、下へ払うと前)。中身を指に合わせて動かし、十分にずらして離すと
 * 画面の外へ送り出して onShift を呼ぶ。resetKey が変わったら、新しい期間を反対側から入れる。
 * 決めた向きと違う動き (横の枠での縦のスクロールなど) は、そのままブラウザーに任せる。
 */
export function PeriodSwipe({
  axis,
  onShift,
  resetKey,
  className,
  children,
}: {
  axis: "x" | "y";
  onShift: (direction: 1 | -1) => void;
  /** 表示中の期間を表す値。 */
  resetKey: string;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ axis, onShift });
  latest.current = { axis, onShift };
  /** スワイプで移ったときに、新しい期間が入ってくる向き (1 = 次へ進んだ)。 */
  const entering = useRef<1 | -1 | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const size = () => {
    const root = rootRef.current;
    if (!root) return 0;
    return latest.current.axis === "x" ? root.offsetWidth : root.offsetHeight;
  };

  const place = (offset: number, animate: boolean) => {
    const content = contentRef.current;
    if (!content) return;
    content.style.transition =
      animate && !motionOff() ? `transform ${SETTLE_MS}ms ease-out` : "";
    content.style.transform =
      offset === 0
        ? ""
        : latest.current.axis === "x"
          ? `translateX(${offset}px)`
          : `translateY(${offset}px)`;
  };

  // biome-ignore lint/correctness/useExhaustiveDependencies: place と size は ref だけを読む
  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    let gesture: {
      startX: number;
      startY: number;
      target: EventTarget | null;
      /** 動きの向きを決めたか。決めた向きがこの枠のものなら true。 */
      locked: boolean | null;
      offset: number;
      last: number;
      lastTime: number;
      velocity: number;
    } | null = null;

    const onStart = (event: TouchEvent) => {
      if (event.touches.length !== 1 || timer.current) {
        gesture = null;
        return;
      }
      const touch = event.touches[0];
      if (!touch || insideTextField(event.target)) return;
      if (
        latest.current.axis === "x" &&
        (startsDrawerOpen(touch.clientX, window.innerWidth) ||
          touch.clientX >= window.innerWidth - EDGE_PX)
      ) {
        return;
      }
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        target: event.target,
        locked: null,
        offset: 0,
        last: 0,
        lastTime: event.timeStamp,
        velocity: 0,
      };
    };

    const onMove = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (!gesture || !touch || event.touches.length !== 1) return;
      const dx = touch.clientX - gesture.startX;
      const dy = touch.clientY - gesture.startY;
      if (gesture.locked === null) {
        const found = swipeAxis(dx, dy);
        if (!found) return;
        gesture.locked =
          found === latest.current.axis &&
          !(
            found === "x" &&
            insideSidewaysScroller(
              gesture.target,
              root,
              dx < 0 ? "left" : "right",
            )
          );
      }
      if (!gesture.locked) return;
      if (event.cancelable) event.preventDefault();
      const offset = latest.current.axis === "x" ? dx : dy;
      const elapsed = event.timeStamp - gesture.lastTime;
      if (elapsed > 0) {
        gesture.velocity = (offset - gesture.last) / elapsed;
        gesture.last = offset;
        gesture.lastTime = event.timeStamp;
      }
      gesture.offset = offset;
      place(offset, false);
    };

    const onEnd = () => {
      const done = gesture;
      gesture = null;
      if (!done?.locked) return;
      const full = size();
      if (!shouldCommit(done.offset, full, done.velocity)) {
        place(0, true);
        return;
      }
      const direction: 1 | -1 = done.offset < 0 ? 1 : -1;
      if (motionOff()) {
        place(0, false);
        latest.current.onShift(direction);
        return;
      }
      // 画面の外まで送り出してから移る。
      place(direction === 1 ? -full : full, true);
      timer.current = setTimeout(() => {
        timer.current = null;
        entering.current = direction;
        latest.current.onShift(direction);
      }, SETTLE_MS);
    };

    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onEnd);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onEnd);
    };
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // 期間が変わったら、新しい期間を反対側から入れる (ボタンで移ったときは動かさない)。
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey が変わったときだけ動かす
  useLayoutEffect(() => {
    const direction = entering.current;
    entering.current = null;
    if (direction === null) {
      place(0, false);
      return;
    }
    const full = size();
    place(direction === 1 ? full : -full, false);
    // 位置を確定させてから、元の位置へ動かす。
    void contentRef.current?.offsetWidth;
    place(0, true);
  }, [resetKey]);

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        // 決めた向きの動きは、ブラウザーのスクロールにせずこの枠で受け取る。
        axis === "x" ? "touch-pan-y" : "touch-pan-x",
        className,
      )}
    >
      <div ref={contentRef} className="flex min-h-0 flex-1 flex-col">
        {children}
      </div>
    </div>
  );
}
