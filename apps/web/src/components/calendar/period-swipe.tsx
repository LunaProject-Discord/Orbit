"use client";

import { cn } from "cn";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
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
/** onFlick があるとき、この時間 (ms) より短く、この速さ (px/ms) より速い動きをフリックとみなす。 */
const FLICK_MS = 250;
const FLICK_VELOCITY = 0.5;
/** フリックとみなす最小の移動量 (px)。 */
const FLICK_MIN_PX = 24;

/**
 * 中身の動く部分に付ける class。PeriodSwipe が離したあとに動かしている間だけ、transform を
 * なめらかに変える。
 */
export const PAN_TRANSITION =
  "[[data-settling]_&]:transition-transform [[data-settling]_&]:duration-180 [[data-settling]_&]:ease-out";

function motionOff(): boolean {
  return (
    document.documentElement.dataset.motion === "off" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * 指でずらして前後の期間へ移る枠。axis が "x" なら横 (左へ払うと次、右へ払うと前)、
 * "y" なら縦 (上へ払うと次、下へ払うと前)。決めた向きと違う動き (横の枠での縦のスクロール
 * など) は、そのままブラウザーに任せる。
 *
 * 前後の期間は中身が描いておく (連続して見えるように)。この枠は、指でずらした量を CSS 変数
 * --pan (px) に入れるだけで、中身はそれを transform に足して動かす。動かしている途中
 * (離したあと) は枠に data-settling が付くので、そのときだけ transition を効かせる
 * (PAN_TRANSITION)。十分にずらして離すと、隣の期間がちょうど収まる位置まで動かしてから
 * onShift を呼び、期間が変わったら (resetKey) --pan を 0 に戻す。
 *
 * 隣の期間までの距離は、中身の印から測る。次へは [data-pan-current] (今の期間) の大きさ、
 * 前へは [data-pan-prev] (前の期間) があればその大きさ、無ければ今の期間と同じ。
 *
 * onFlick を渡すと、短く素早い払い (フリック) は期間の移動ではなく onFlick に回す
 * (向きは onShift と同じで、上・左へ払うと 1)。このときの期間の移動は、ゆっくりずらして
 * 十分な距離を動かしたときだけになる。
 */
export function PeriodSwipe({
  axis,
  onShift,
  onFlick,
  resetKey,
  className,
  children,
}: {
  axis: "x" | "y";
  onShift: (direction: 1 | -1) => void;
  onFlick?: (direction: 1 | -1) => void;
  /** 表示中の期間を表す値。 */
  resetKey: string;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ axis, onShift, onFlick });
  latest.current = { axis, onShift, onFlick };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  /** 隣の期間までの距離 (px)。 */
  const distance = (direction: 1 | -1) => {
    const content = contentRef.current;
    if (!content) return 0;
    const measure = (selector: string) => {
      const element = content.querySelector<HTMLElement>(selector);
      if (!element) return null;
      return latest.current.axis === "x"
        ? element.offsetWidth
        : element.offsetHeight;
    };
    const current =
      measure("[data-pan-current]") ??
      (latest.current.axis === "x"
        ? content.offsetWidth
        : content.offsetHeight);
    return direction === 1 ? current : (measure("[data-pan-prev]") ?? current);
  };

  const place = (offset: number, animate: boolean) => {
    const content = contentRef.current;
    if (!content) return;
    if (animate && !motionOff()) content.dataset.settling = "";
    else delete content.dataset.settling;
    content.style.setProperty("--pan", `${offset}px`);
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
      startTime: number;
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
        startTime: event.timeStamp,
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
      // 隣の期間より先へはずらさない。
      const raw = latest.current.axis === "x" ? dx : dy;
      const offset = Math.max(-distance(1), Math.min(distance(-1), raw));
      const elapsed = event.timeStamp - gesture.lastTime;
      if (elapsed > 0) {
        gesture.velocity = (offset - gesture.last) / elapsed;
        gesture.last = offset;
        gesture.lastTime = event.timeStamp;
      }
      gesture.offset = offset;
      place(offset, false);
    };

    const onEnd = (event: TouchEvent) => {
      const done = gesture;
      gesture = null;
      if (!done?.locked) return;
      const onFlick = latest.current.onFlick;
      if (onFlick) {
        const flick =
          event.timeStamp - done.startTime < FLICK_MS &&
          Math.abs(done.offset) >= FLICK_MIN_PX &&
          Math.abs(done.velocity) >= FLICK_VELOCITY &&
          Math.sign(done.velocity) === Math.sign(done.offset);
        if (flick) {
          place(0, true);
          settleLater(() => {});
          onFlick(done.offset < 0 ? 1 : -1);
          return;
        }
      }
      // フリックを別に受け取るときは、期間の移動は距離だけで決める。
      const velocity = onFlick ? 0 : done.velocity;
      if (!shouldCommit(done.offset, distance(1), velocity)) {
        place(0, true);
        settleLater(() => {});
        return;
      }
      const direction: 1 | -1 = done.offset < 0 ? 1 : -1;
      if (motionOff()) {
        place(0, false);
        latest.current.onShift(direction);
        return;
      }
      // 隣の期間がちょうど収まる位置まで動かしてから移る。
      place(direction === 1 ? -distance(1) : distance(-1), true);
      settleLater(() => latest.current.onShift(direction));
    };

    /** 途中で取り消された (OS がジェスチャーを取ったなど) ときは、元の位置へ戻すだけ。 */
    const onCancel = () => {
      const done = gesture;
      gesture = null;
      if (!done?.locked) return;
      place(0, true);
      settleLater(() => {});
    };

    /** 動き終わったら、data-settling を外して then を呼ぶ。 */
    const settleLater = (then: () => void) => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => {
        timer.current = null;
        const content = contentRef.current;
        if (content) delete content.dataset.settling;
        then();
      }, SETTLE_MS);
    };

    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onCancel);
    return () => {
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onCancel);
    };
  }, []);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  // 期間が変わったら、ずらした量を 0 に戻す。隣の期間が今の期間として同じ位置に描かれるので、
  // 動かさずに戻せば途切れずにつながって見える。
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey が変わったときだけ動かす
  useLayoutEffect(() => {
    place(0, false);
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
      <div
        ref={contentRef}
        className="flex min-h-0 flex-1 flex-col"
        style={{ "--pan": "0px" } as CSSProperties}
      >
        {children}
      </div>
    </div>
  );
}
