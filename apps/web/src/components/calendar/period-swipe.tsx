"use client";

import { cn } from "cn";
import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import {
  createWheelGate,
  createWheelStepper,
  insideVerticalScroller,
  wheelAxis,
  wheelSample,
} from "@/lib/calendar/wheel-shift";
import { startsDrawerOpen } from "@/lib/drawer-swipe";
import {
  insideSidewaysScroller,
  insideTextField,
  SWIPE_SLOP,
  shouldCommit,
  swipeAxis,
} from "@/lib/swipe";

/** 指を離したあと、元の位置へ戻る / 画面の外へ出るまでの時間 (ms)。 */
const SETTLE_MS = 180;
/** 画面の右端から始めた横の動きは、端末の「戻る」などの操作に任せる (px)。 */
const EDGE_PX = 20;
/** ホイールやタッチパッドで、ここまでずらしたらすぐ隣の期間へ移る (px。隣までの半分が上限)。 */
const WHEEL_REACH_PX = 200;
/** 1 回の入力がこれ以上なら (マウスのホイールの 1 目盛り、勢いよく払った)、すぐ隣の期間へ移る (px)。 */
const WHEEL_FLICK_PX = 50;
/** ホイールやタッチパッドの動きが止まったとき、これ以上ずらしていれば隣の期間へ移る (px)。 */
const WHEEL_LIGHT_PX = 48;
/** ホイールやタッチパッドの入力がこれだけ途切れたら、動きが止まったとみなす (ms)。 */
const WHEEL_IDLE_MS = 120;
/** 別の向きにスクロールした直後は、この向きの動きを期間の移動にしない (ms)。 */
const WHEEL_AXIS_HOLD_MS = 150;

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
 * マウスのホイールやタッチパッドでも同じように動かせる。決めた向きのホイール (横の枠なら、
 * タッチパッドの 2 本指の横の動きや Shift + ホイール) は、動かした分だけ中身をずらし、十分に
 * ずらすか動きが止まったところで隣の期間へ移る (少しだけなら元へ戻す)。crossWheel が true の
 * 横の枠では、縦のホイールでも前後へ移る (中に縦にスクロールできる枠があれば、そちらに任せる)。
 */
export function PeriodSwipe({
  axis,
  onShift,
  resetKey,
  crossWheel = false,
  className,
  children,
}: {
  axis: "x" | "y";
  onShift: (direction: 1 | -1) => void;
  /** 表示中の期間を表す値。 */
  resetKey: string;
  /** 横の枠で、縦のホイールでも前後の期間へ移るか (縦にスクロールしない表示用)。 */
  crossWheel?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const latest = useRef({ axis, onShift, crossWheel });
  latest.current = { axis, onShift, crossWheel };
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

    // マウスのホイール・タッチパッド。
    const gate = createWheelGate();
    const stepper = createWheelStepper();
    /** ホイールでずらしている量 (px)。 */
    let wheelOffset = 0;
    let wheelIdle: ReturnType<typeof setTimeout> | null = null;
    let otherAxisTime = Number.NEGATIVE_INFINITY;

    const onWheel = (event: WheelEvent) => {
      // Ctrl (タッチパッドのつまむ動きも Ctrl 付きで届く) はページの拡大縮小に任せる。
      if (event.ctrlKey || event.metaKey || insideTextField(event.target)) {
        return;
      }
      const own = latest.current.axis;
      const eventAxis = wheelAxis(event);
      const sample = wheelSample(event, eventAxis);
      if (!sample) return;
      if (eventAxis !== own) {
        otherAxisTime = sample.time;
        if (!latest.current.crossWheel || eventAxis !== "y") return;
        if (insideVerticalScroller(event.target, root)) return;
        event.preventDefault();
        // 動かしている間の入力も数える (慣性の続きかどうかを見分けるため)。
        const direction = stepper.push(sample);
        if (direction && !timer.current) shiftBy(direction);
        return;
      }
      if (wheelOffset === 0) {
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
      const accepted = gate.accepts(sample);
      if (timer.current || gesture?.locked || !accepted) return;
      const next = distance(1);
      const prev = distance(-1);
      wheelOffset = Math.max(-next, Math.min(prev, wheelOffset - sample.delta));
      if (wheelIdle) clearTimeout(wheelIdle);
      wheelIdle = null;
      const reach = Math.min(
        WHEEL_REACH_PX,
        (wheelOffset < 0 ? next : prev) / 2,
      );
      if (
        sample.notch ||
        Math.abs(sample.delta) >= WHEEL_FLICK_PX ||
        Math.abs(wheelOffset) >= reach
      ) {
        endWheel(true);
        return;
      }
      place(wheelOffset, false);
      wheelIdle = setTimeout(() => {
        wheelIdle = null;
        endWheel(Math.abs(wheelOffset) >= WHEEL_LIGHT_PX);
      }, WHEEL_IDLE_MS);
    };

    /** ホイールでずらすのを終える。commit なら隣の期間へ移り、そうでなければ元の位置へ戻す。 */
    const endWheel = (commit: boolean) => {
      const offset = wheelOffset;
      wheelOffset = 0;
      if (commit && offset !== 0) {
        gate.close();
        shiftBy(offset < 0 ? 1 : -1);
        return;
      }
      place(0, true);
      settleLater(() => {});
    };

    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onCancel);
    return () => {
      if (wheelIdle) clearTimeout(wheelIdle);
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

/**
 * 前後の期間を描いていない表示 (広い画面の月) 用の枠。マウスのホイール・タッチパッド・指で
 * 払う動きを受け取り、十分に動かしたら onShift を呼ぶ (中身は動かさない。切り替えの動きは
 * 呼び出し側が付ける)。縦でも横でも受け取り、どちらの向きだったかを axis で渡す。
 * 中にスクロールできる枠があれば、その向きの動きはそちらに任せる。
 */
export function PeriodStep({
  onShift,
  className,
  children,
}: {
  onShift: (direction: 1 | -1, axis: "x" | "y") => void;
  className?: string;
  children: ReactNode;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const latest = useRef(onShift);
  latest.current = onShift;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const steppers = { x: createWheelStepper(), y: createWheelStepper() };

    const onWheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey || insideTextField(event.target)) {
        return;
      }
      const axis = wheelAxis(event);
      const sample = wheelSample(event, axis);
      if (!sample) return;
      if (
        axis === "x"
          ? insideSidewaysScroller(
              event.target,
              root,
              sample.delta > 0 ? "left" : "right",
            )
          : insideVerticalScroller(event.target, root)
      ) {
        return;
      }
      event.preventDefault();
      const direction = steppers[axis].push(sample);
      if (direction) latest.current(direction, axis);
    };

    let gesture: {
      startX: number;
      startY: number;
      axis: "x" | "y" | null;
      offset: number;
      last: number;
      lastTime: number;
      velocity: number;
    } | null = null;

    const onStart = (event: TouchEvent) => {
      const touch = event.touches[0];
      if (
        event.touches.length !== 1 ||
        !touch ||
        insideTextField(event.target)
      ) {
        gesture = null;
        return;
      }
      gesture = {
        startX: touch.clientX,
        startY: touch.clientY,
        axis: null,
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
      if (gesture.axis === null) {
        if (Math.hypot(dx, dy) < SWIPE_SLOP) return;
        gesture.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y";
      }
      if (event.cancelable) event.preventDefault();
      const offset = gesture.axis === "x" ? dx : dy;
      const elapsed = event.timeStamp - gesture.lastTime;
      if (elapsed > 0) {
        gesture.velocity = (offset - gesture.last) / elapsed;
        gesture.last = offset;
        gesture.lastTime = event.timeStamp;
      }
      gesture.offset = offset;
    };
    const onEnd = () => {
      const done = gesture;
      gesture = null;
      if (!done?.axis) return;
      const size = done.axis === "x" ? root.offsetWidth : root.offsetHeight;
      if (!shouldCommit(done.offset, size, done.velocity)) return;
      latest.current(done.offset < 0 ? 1 : -1, done.axis);
    };
    const onCancel = () => {
      gesture = null;
    };

    root.addEventListener("wheel", onWheel, { passive: false });
    root.addEventListener("touchstart", onStart, { passive: true });
    root.addEventListener("touchmove", onMove, { passive: false });
    root.addEventListener("touchend", onEnd);
    root.addEventListener("touchcancel", onCancel);
    return () => {
      root.removeEventListener("wheel", onWheel);
      root.removeEventListener("touchstart", onStart);
      root.removeEventListener("touchmove", onMove);
      root.removeEventListener("touchend", onEnd);
      root.removeEventListener("touchcancel", onCancel);
    };
  }, []);

  return (
    // 指の動きは、ブラウザーのスクロールにせずこの枠で受け取る。
    <div
      ref={rootRef}
      className={cn("flex min-h-0 touch-none flex-col", className)}
    >
      {children}
    </div>
  );
}
