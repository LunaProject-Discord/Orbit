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
  createWheelMotion,
  createWheelStepper,
  insideVerticalScroller,
  isFingerUp,
  WHEEL_GAP_MS,
  WHEEL_NOTCH_PX,
  WHEEL_RELEASE_HOLD_MS,
  WHEEL_STALL_MS,
  wheelAxis,
  wheelSample,
} from "@/lib/calendar/wheel-shift";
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
/**
 * タッチパッドの指を離したとき、これ以上ずらしていれば隣の期間へ移る (px)。これより少なくても、
 * 勢いよく払っていれば移る (shouldCommit)。
 */
const WHEEL_COMMIT_PX = 64;
/** ホイールやタッチパッドの入力がこれだけ途切れたら、動きが止まったとみなす (ms)。 */
const WHEEL_IDLE_MS = 120;
/** 別の向きにスクロールした直後は、この向きの動きを期間の移動にしない (ms)。 */
const WHEEL_AXIS_HOLD_MS = 150;
/** 期間を移したあと、画面が固まっていないかを見ておく時間 (ms)。慣性の続く長さより長く。 */
const FRAME_WATCH_MS = 4000;
/** 固まっていた画面が動き出してから、たまっていた入力が届き終わるまでと見る時間 (ms)。 */
const STALL_FLUSH_MS = 34;
/** 入力の無いコマがこの数だけ続いたら、手を止めていたと見る。 */
const QUIET_FRAMES = 3;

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
 * タッチパッドでも同じように動かせる。決めた向きの動き (横の枠なら 2 本指の横の動き) は、
 * 動かした分だけ中身をずらし、指を離したところ (指を離した印の入力が届いた、慣性に変わった、
 * 入力が止まった) で、十分にずらしていたか勢いがあれば隣の期間へ移る (そうでなければ元へ戻す)。
 * 離したあとの慣性の続きでは動かさない。マウスのホイール (横の枠なら Shift + ホイール) は、
 * 1 目盛りで 1 つ移る。crossWheel が true の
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
      settleLater(() => {
        // ここから中身を描き直す。画面が固まって慣性の入力がまとまって届いても見分けられるよう、
        // コマの進み具合を見ておく。
        watchFrames();
        latest.current.onShift(direction);
      });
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
    /** タッチパッドでずらしている量 (px)。 */
    let wheelOffset = 0;
    /** タッチパッドでずらしている途中なら、その動き。 */
    let motion: ReturnType<typeof createWheelMotion> | null = null;
    /** ずらしている途中の、いまの速さ (px/ms。中身の動く向き)。 */
    let wheelVelocity = 0;
    /** この枠の向きの、前の入力の時刻。 */
    let ownWheelTime = Number.NEGATIVE_INFINITY;
    let wheelIdle: ReturnType<typeof setTimeout> | null = null;
    let otherAxisTime = Number.NEGATIVE_INFINITY;
    /**
     * 期間を移したあとしばらく、コマが進んだ時刻を控える。描き直しなどで画面が固まると、その間の
     * 入力が 1 つにまとまって届き、間を空けた大きな動きに見える。固まっていたかを見分けるため。
     */
    let lastFrame = 0;
    /** 固まっていた画面が、最後に動き出した時刻。 */
    let stallEndedAt = Number.NEGATIVE_INFINITY;
    let watchUntil = 0;
    let frameHandle: number | null = null;
    /** 前の入力のあとに進んだコマの数。 */
    let framesSinceWheel = 0;
    const onFrame = () => {
      const now = performance.now();
      framesSinceWheel += 1;
      if (now - lastFrame > WHEEL_STALL_MS) stallEndedAt = now;
      lastFrame = now;
      frameHandle = now < watchUntil ? requestAnimationFrame(onFrame) : null;
    };
    const watchFrames = () => {
      const now = performance.now();
      watchUntil = now + FRAME_WATCH_MS;
      if (frameHandle !== null) return;
      lastFrame = now;
      frameHandle = requestAnimationFrame(onFrame);
    };
    /**
     * この入力の直前に、画面が固まっていたか。固まっている間にたまった入力は、動き出してすぐ
     * (コマより先のことも、コマのすぐあとのこともある) に届く。しばらく前に固まっていただけなら、
     * この入力とは関係ない (手を止めていたあとの、新しい動きの最初の入力など)。
     */
    const stalled = () => {
      if (frameHandle === null) return false;
      const now = performance.now();
      return (
        now - lastFrame > WHEEL_STALL_MS || now - stallEndedAt < STALL_FLUSH_MS
      );
    };

    /**
     * 前の入力のあと、入力の無いコマが続いていたか (手を止めていた)。入力ごとに 1 回だけ呼ぶ。
     * 慣性の入力は 1 コマに 1 つ届くので、コマが遅いだけなら、間のコマは 1 つしか無い。
     */
    const quiet = () => {
      const frames = framesSinceWheel;
      framesSinceWheel = 0;
      return frameHandle === null || frames >= QUIET_FRAMES;
    };

    const onWheel = (event: WheelEvent) => {
      // Ctrl (タッチパッドのつまむ動きも Ctrl 付きで届く) はページの拡大縮小に任せる。
      if (event.ctrlKey || event.metaKey || insideTextField(event.target)) {
        return;
      }
      const own = latest.current.axis;
      if (event.deltaX === 0 && event.deltaY === 0) {
        // 指を離した印。ずらしている途中なら、ここで終える。
        if (motion && isFingerUp(event)) releaseWheel();
        return;
      }
      const eventAxis = wheelAxis(event);
      const sample = wheelSample(event, eventAxis);
      if (!sample) return;
      if (eventAxis !== own) {
        otherAxisTime = sample.time;
        if (!latest.current.crossWheel || eventAxis !== "y") return;
        if (insideVerticalScroller(event.target, root)) return;
        event.preventDefault();
        // 動かしている間の入力も数える (慣性の続きかどうかを見分けるため)。
        const direction = stepper.push(sample, stalled(), quiet());
        if (direction && !timer.current && !motion) {
          watchFrames();
          shiftBy(direction);
        }
        return;
      }
      if (!motion) {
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
      const isolated = sample.time - ownWheelTime > WHEEL_GAP_MS;
      ownWheelTime = sample.time;
      const accepted = gate.accepts(sample, stalled(), quiet());
      if (timer.current || gesture?.locked || !accepted) return;
      if (!motion) {
        // マウスのホイールの 1 目盛り (間を空けて届く大きな入力) は、すぐに 1 つ移る。
        if (
          sample.notch ||
          (isolated && Math.abs(sample.delta) >= WHEEL_NOTCH_PX)
        ) {
          gate.close();
          watchFrames();
          shiftBy(sample.delta > 0 ? 1 : -1);
          return;
        }
        motion = createWheelMotion(own);
        wheelVelocity = 0;
      }
      const next = distance(1);
      const prev = distance(-1);
      wheelOffset = Math.max(-next, Math.min(prev, wheelOffset - sample.delta));
      if (wheelIdle) clearTimeout(wheelIdle);
      wheelIdle = null;
      place(wheelOffset, false);
      if (wheelOffset <= -next || wheelOffset >= prev) {
        // 隣の期間が収まるところまでずらしたら、指を離すのを待たずに移る (もう動かす分が無い)。
        const direction = wheelOffset < 0 ? 1 : -1;
        motion = null;
        wheelOffset = 0;
        gate.close();
        watchFrames();
        latest.current.onShift(direction);
        return;
      }
      const state = motion.push(sample);
      wheelVelocity = -state.velocity;
      if (state.momentum) {
        releaseWheel();
        return;
      }
      wheelIdle = setTimeout(releaseWheel, WHEEL_IDLE_MS);
    };

    /**
     * タッチパッドの指を離した。十分にずらしていたか勢いがあれば隣の期間へ移り、そうでなければ
     * 元の位置へ戻す。このあとに続く慣性の入力は、次の動きが始まるまで捨てる。
     */
    const releaseWheel = () => {
      if (wheelIdle) clearTimeout(wheelIdle);
      wheelIdle = null;
      const offset = wheelOffset;
      const velocity = wheelVelocity;
      motion = null;
      wheelOffset = 0;
      gate.close(WHEEL_RELEASE_HOLD_MS);
      if (offset === 0) return;
      const direction = offset < 0 ? 1 : -1;
      if (
        Math.abs(offset) >= WHEEL_COMMIT_PX ||
        shouldCommit(offset, distance(direction), velocity)
      ) {
        watchFrames();
        shiftBy(direction);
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
      if (frameHandle !== null) cancelAnimationFrame(frameHandle);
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
