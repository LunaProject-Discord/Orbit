"use client";

import { cn } from "cn";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import { flushSync } from "react-dom";
import {
  createWheelPan,
  insideVerticalScroller,
  isFingerUp,
  type WheelPanResult,
  wheelAxis,
  wheelSample,
} from "@/lib/calendar/wheel-shift";
import { startsDrawerOpen } from "@/lib/drawer-swipe";
import {
  insideSidewaysScroller,
  insideTextField,
  pinchZoomed,
  shouldCommit,
  swipeAxis,
} from "@/lib/swipe";

/** 指を離したあと、元の位置へ戻る / 画面の外へ出るまでの時間 (ms)。 */
const SETTLE_MS = 180;
/** 画面の右端から始めた横の動きは、端末の「戻る」などの操作に任せる (px)。 */
const EDGE_PX = 20;
/** ホイールやタッチパッドの入力がこれだけ途切れたら、動きが止まったとみなす (ms)。 */
const WHEEL_IDLE_MS = 120;
/** 別の向きにスクロールした直後は、この向きの動きを期間の移動にしない (ms)。 */
const WHEEL_AXIS_HOLD_MS = 150;
/** これより少ないずれは、動かさずに元へ戻す (px)。 */
const WHEEL_SNAP_PX = 4;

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
 * マウスのホイールやタッチパッドでも同じように動かせる。決めた向きの動き (横の枠なら、
 * タッチパッドの 2 本指の横の動きや Shift + ホイール) は、動かした分だけ中身をずらし、十分に
 * ずれたところで隣の期間へ 1 つだけ移る。そのあとに続く入力 (払いの残り、指を離したあとの慣性、
 * ホイールの空回り) では動かさず、次の動きが始まったら、また受け付ける (判定は
 * lib/calendar/wheel-shift.ts の createWheelPan)。少しだけ動かして止めたら元へ戻す。
 * crossWheel が true の
 * 横の枠では、縦のホイールでも前後へ移る (中に縦にスクロールできる枠があれば、そちらに任せる)。
 *
 * shiftFirst が true なら、十分にずらして離したときに先に onShift を呼び、期間が変わってから
 * 隣の期間 (今の期間になったもの) を、離した位置から収まる位置まで動かす。期間によって大きさが
 * 変わる表示 (週の数が変わる月) で、大きさの変化と移る動きを同時に見せるため。期間が変わった
 * 直後の大きさ (中身はまだ前の期間の大きさで描いている) から、動かし始める位置を測る。
 */
export function PeriodSwipe({
  axis,
  onShift,
  resetKey,
  crossWheel = false,
  shiftFirst = false,
  className,
  children,
}: {
  axis: "x" | "y";
  onShift: (direction: 1 | -1) => void;
  /** 表示中の期間を表す値。 */
  resetKey: string;
  /** 横の枠で、縦のホイールでも前後の期間へ移るか (縦にスクロールしない表示用)。 */
  crossWheel?: boolean;
  /** 移るときに先に onShift を呼び、期間が変わってから動かすか。 */
  shiftFirst?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ axis, onShift, crossWheel, shiftFirst });
  latest.current = { axis, onShift, crossWheel, shiftFirst };
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** shiftFirst で先に移ったときの、向きと離した位置 (期間が変わったら動かし始める)。 */
  const pending = useRef<{ direction: 1 | -1; offset: number } | null>(null);

  /** 隣の期間までの距離 (px)。 */
  const distance = (direction: 1 | -1) => {
    const content = contentRef.current;
    if (!content) return 0;
    const current = measure("[data-pan-current]") ?? contentSize(content);
    return direction === 1 ? current : (measure("[data-pan-prev]") ?? current);
  };

  const contentSize = (content: HTMLElement) =>
    latest.current.axis === "x" ? content.offsetWidth : content.offsetHeight;

  /** 中身の印の付いた部分の大きさ (px)。無ければ null。 */
  const measure = (selector: string) => {
    const element = contentRef.current?.querySelector<HTMLElement>(selector);
    if (!element) return null;
    return latest.current.axis === "x"
      ? element.offsetWidth
      : element.offsetHeight;
  };

  const place = (offset: number, animate: boolean) => {
    const content = contentRef.current;
    if (!content) return;
    if (animate && !motionOff()) content.dataset.settling = "";
    else delete content.dataset.settling;
    content.style.setProperty("--pan", `${offset}px`);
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
      // 標準のピンチで拡大している間の 1 本指の動きは、拡大した画面の見る場所を動かす。
      if (!touch || insideTextField(event.target) || pinchZoomed()) return;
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

    const onEnd = () => {
      const done = gesture;
      gesture = null;
      if (!done?.locked) return;
      if (!shouldCommit(done.offset, distance(1), done.velocity)) {
        place(0, true);
        settleLater(() => {});
        return;
      }
      shiftBy(done.offset < 0 ? 1 : -1);
    };

    /** 隣の期間がちょうど収まる位置まで動かしてから移る。 */
    const shiftBy = (direction: 1 | -1) => {
      if (motionOff()) {
        place(0, false);
        latest.current.onShift(direction);
        return;
      }
      if (latest.current.shiftFirst) {
        const content = contentRef.current;
        const offset = content
          ? Number.parseFloat(content.style.getPropertyValue("--pan")) || 0
          : 0;
        pending.current = { direction, offset };
        // 期間が変わったら、この中で描き直して動かし始める (useLayoutEffect)。
        flushSync(() => latest.current.onShift(direction));
        // 期間が変わらなかったとき (移れない期間など) は、元の位置へ戻す。
        if (pending.current) {
          pending.current = null;
          place(0, true);
          settleLater(() => {});
        }
        return;
      }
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

    // マウスのホイール・タッチパッド。
    /** この枠の向きの動き (中身をずらす)。 */
    const pan = createWheelPan();
    /** 横の枠での縦のホイール (crossWheel。中身はずらさず、移るだけ)。 */
    const crossPan = createWheelPan();
    let wheelIdle: ReturnType<typeof setTimeout> | null = null;
    let crossIdle: ReturnType<typeof setTimeout> | null = null;
    let otherAxisTime = Number.NEGATIVE_INFINITY;

    /** この枠の向きの判定の結果どおりに、中身を動かす。 */
    const applyPan = (result: WheelPanResult) => {
      if (wheelIdle) clearTimeout(wheelIdle);
      wheelIdle = null;
      if (result.type === "move") {
        place(result.offset, false);
        wheelIdle = setTimeout(() => {
          wheelIdle = null;
          applyPan(pan.idle());
        }, WHEEL_IDLE_MS);
      } else if (result.type === "commit") {
        shiftBy(result.direction);
      } else if (result.type === "revert") {
        if (Math.abs(result.from) < WHEEL_SNAP_PX) {
          place(0, false);
          return;
        }
        place(0, true);
        settleLater(() => {});
      }
    };

    const applyCross = (result: WheelPanResult) => {
      if (crossIdle) clearTimeout(crossIdle);
      crossIdle = null;
      if (result.type === "move") {
        crossIdle = setTimeout(() => {
          crossIdle = null;
          applyCross(crossPan.idle());
        }, WHEEL_IDLE_MS);
      } else if (result.type === "commit") {
        shiftBy(result.direction);
      }
    };

    const onWheel = (event: WheelEvent) => {
      // Ctrl (タッチパッドのつまむ動きも Ctrl 付きで届く) はページの拡大縮小に任せる。
      // 標準のピンチで拡大している間の横の動きは、拡大した画面の見る場所を動かす。
      if (
        event.ctrlKey ||
        event.metaKey ||
        insideTextField(event.target) ||
        pinchZoomed()
      ) {
        return;
      }
      const own = latest.current.axis;
      if (event.deltaX === 0 && event.deltaY === 0) {
        // 指を離した印。ずらしている途中なら、ここで終える (続く慣性では動かさない)。
        if (isFingerUp(event)) {
          applyPan(pan.fingerUp(event.timeStamp));
          applyCross(crossPan.fingerUp(event.timeStamp));
        }
        return;
      }
      const eventAxis = wheelAxis(event);
      const sample = wheelSample(event, eventAxis);
      if (!sample) return;
      /** ほかの操作で動かしている途中 (離したあとの動き、指でずらしている) か。 */
      const busy = timer.current !== null || gesture?.locked === true;
      if (eventAxis !== own) {
        otherAxisTime = sample.time;
        if (!latest.current.crossWheel || eventAxis !== "y") return;
        if (insideVerticalScroller(event.target, root)) return;
        event.preventDefault();
        if (busy || pan.isTracking()) {
          crossPan.observe(sample);
          return;
        }
        // 段階的に移るので、距離は気にしない。
        applyCross(
          crossPan.push(
            sample,
            Number.POSITIVE_INFINITY,
            Number.POSITIVE_INFINITY,
          ),
        );
        return;
      }
      if (!pan.isTracking()) {
        // 縦にスクロールしている途中の、わずかな横の動きでは移らない。
        if (sample.time - otherAxisTime < WHEEL_AXIS_HOLD_MS) return;
        if (
          own === "x"
            ? insideSidewaysScroller(
                event.target,
                root,
                sample.delta > 0 ? "left" : "right",
              )
            : insideVerticalScroller(event.target, root)
        ) {
          return;
        }
      }
      // ブラウザーの「戻る・進む」(横に払う) にもしない。
      event.preventDefault();
      if (busy) {
        pan.observe(sample);
        return;
      }
      applyPan(pan.push(sample, distance(1), distance(-1)));
    };

    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onCancel);
    return () => {
      if (wheelIdle) clearTimeout(wheelIdle);
      if (crossIdle) clearTimeout(crossIdle);
      root.removeEventListener("wheel", onWheel);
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
  //
  // shiftFirst で先に移ったときは、離したときに見えていた位置から動かし始める。次へ移ったなら、
  // 前の期間 (さっきまでの今の期間) の大きさだけ下 (右) から、前へ移ったなら、今の期間
  // (さっきまでの前の期間) の大きさだけ上 (左) から。
  // biome-ignore lint/correctness/useExhaustiveDependencies: resetKey が変わったときだけ動かす
  useLayoutEffect(() => {
    const moving = pending.current;
    pending.current = null;
    const content = contentRef.current;
    if (!moving || !content) {
      place(0, false);
      return;
    }
    const from =
      moving.direction === 1
        ? moving.offset + (measure("[data-pan-prev]") ?? contentSize(content))
        : moving.offset -
          (measure("[data-pan-current]") ?? contentSize(content));
    place(from, false);
    // 動かし始める位置を描いたことにしてから、transition を効かせて 0 へ動かす。
    void content.offsetHeight;
    place(0, true);
    settleLater(() => {});
  }, [resetKey]);

  return (
    <div
      ref={rootRef}
      className={cn(
        "flex min-h-0 flex-col overflow-hidden",
        // 決めた向きの動きは、ブラウザーのスクロールにせずこの枠で受け取る
        // (2 本指の拡大縮小は、ブラウザーの標準の動きに任せる)。
        axis === "x" ? "touch-pan-y" : "touch-pan-x",
        "touch-pinch-zoom",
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
