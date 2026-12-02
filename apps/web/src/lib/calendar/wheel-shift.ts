/**
 * マウスのホイールやタッチパッドの動きで、前後の期間へ移るための判定。
 *
 * 流れの始まりから中身を動かし、十分にずれたら 1 つだけ移して、そのあとは「次の動き」が
 * 始まるまで入力を捨てる (lib/wheel-inertia.ts。実機の記録から分かったことも、そこに書いてある)。
 */

import { createWheelInertia, isFingerUp } from "@/lib/wheel-inertia";

export { isFingerUp };

/** 行単位の入力 (マウスのホイールの 1 目盛り) を px に直すときの 1 行の高さ。 */
export const WHEEL_LINE_PX = 40;
/** これだけずらしたら、隣の期間へ移る (px)。 */
export const WHEEL_COMMIT_PX = 64;
/**
 * ゆっくりした流れ (MX Master の 1 目盛りなど) は、これだけ続いて (ms)、これだけずれていれば
 * (px) 移る。64px たまるのを待つと、0.4 秒ほどかかってしまうため。
 */
export const WHEEL_SLOW_MS = 160;
export const WHEEL_SLOW_PX = 30;
/** 入力が止まったとき、これ以上ずれていれば移る (px)。目盛りの小さいマウスのため。 */
export const WHEEL_IDLE_PX = 20;
/** 指を離したとき、これ以上ずれていて (px)、これ以上の速さ (px/ms) なら移る。 */
export const WHEEL_FLICK_PX = 32;
export const WHEEL_FLICK_SPEED = 0.6;

export type WheelSample = {
  /** 動かした量 (px。下・右が正)。 */
  delta: number;
  /** 入力の時刻 (ms)。 */
  time: number;
  /** 目盛りのあるホイールの入力か (1 目盛りで 1 つ移す)。 */
  notch: boolean;
};

/** ホイールの入力を、向きの決まった 1 つの量に直す。その向きに動いていなければ null。 */
export function wheelSample(
  event: Pick<
    WheelEvent,
    "deltaX" | "deltaY" | "deltaMode" | "timeStamp" | "shiftKey"
  >,
  axis: "x" | "y",
): WheelSample | null {
  // Shift を押しながらの縦のホイールは横の動き (ブラウザーが横に直していないときは、ここで直す)。
  const shifted = event.shiftKey && event.deltaX === 0;
  const raw =
    axis === "x"
      ? shifted
        ? event.deltaY
        : event.deltaX
      : shifted
        ? 0
        : event.deltaY;
  if (raw === 0) return null;
  // deltaMode が 0 (px) でないのは、行やページの単位で届く目盛りのあるホイール (Firefox など)。
  const notch = event.deltaMode !== 0;
  return {
    delta: notch ? raw * WHEEL_LINE_PX : raw,
    time: event.timeStamp,
    notch,
  };
}

/**
 * ホイールの入力が主にどちらの向きか。Shift を押しながらの縦のホイールは横として扱う
 * (ブラウザーが横に直していない場合のため)。
 */
export function wheelAxis(
  event: Pick<WheelEvent, "deltaX" | "deltaY" | "shiftKey">,
): "x" | "y" {
  if (event.shiftKey && event.deltaX === 0 && event.deltaY !== 0) return "x";
  return Math.abs(event.deltaX) > Math.abs(event.deltaY) ? "x" : "y";
}

export type WheelPanResult =
  /** 何もしない (捨てた入力)。 */
  | { type: "none" }
  /** 中身を offset (px) までずらす。 */
  | { type: "move"; offset: number }
  /** 隣の期間へ移る (1: 次、-1: 前)。 */
  | { type: "commit"; direction: 1 | -1 }
  /** 元の位置へ戻す。from: 戻す前にずれていた量 (px)。 */
  | { type: "revert"; from: number };

const NONE: WheelPanResult = { type: "none" };

/**
 * ホイールやタッチパッドの入力の流れから、中身をずらす量と、移るときを決める。
 * 1 つの動きで移るのは 1 回だけ。
 */
export function createWheelPan() {
  /** idle: 待っている。tracking: ずらしている。blocked: 移した (戻した) あとの続きを捨てている。 */
  let phase: "idle" | "tracking" | "blocked" = "idle";
  let offset = 0;
  let startedAt = 0;
  const inertia = createWheelInertia();

  const block = (time: number, sign: number, up = false) => {
    phase = "blocked";
    offset = 0;
    inertia.block(time, sign, up);
  };

  return {
    /** ずらしている途中か。 */
    isTracking() {
      return phase === "tracking";
    },
    /**
     * 入力を見るだけで、動かさない (ほかの操作で動かしている間)。慣性の続きを見分けるために、
     * 入力は控えておく。ずらしている途中だったら、やめる。
     */
    observe(sample: WheelSample) {
      const accepted = inertia.accept(sample);
      if (phase === "tracking" || (phase === "blocked" && accepted)) {
        phase = "idle";
        offset = 0;
      }
    },
    /**
     * 入力を足す。next / prev: 次 / 前の期間までの距離 (px)。そこより先へはずらさない。
     */
    push(sample: WheelSample, next: number, prev: number): WheelPanResult {
      if (!inertia.accept(sample)) return NONE;
      if (phase !== "tracking") {
        phase = "tracking";
        offset = 0;
        startedAt = sample.time;
      }
      offset = Math.max(-next, Math.min(prev, offset - sample.delta));
      if (offset === 0) return { type: "move", offset };
      const size = Math.abs(offset);
      const limit = offset < 0 ? next : prev;
      if (
        sample.notch ||
        size >= Math.min(WHEEL_COMMIT_PX, limit) ||
        (size >= WHEEL_SLOW_PX && sample.time - startedAt >= WHEEL_SLOW_MS)
      ) {
        const direction = offset < 0 ? 1 : -1;
        block(sample.time, Math.sign(sample.delta));
        return { type: "commit", direction };
      }
      return { type: "move", offset };
    },
    /**
     * タッチパッドから指を離した (time: その入力の時刻)。このあとに続く慣性は捨てる。
     * 慣性を捨てている間の軽い払いは、ここで拾うことがある (createWheelInertia の fingerUp)。
     */
    fingerUp(time = inertia.lastTime()): WheelPanResult {
      if (phase === "blocked") {
        const sign = inertia.fingerUp(time);
        if (sign === 0) return NONE;
        return { type: "commit", direction: sign > 0 ? 1 : -1 };
      }
      if (phase !== "tracking") return NONE;
      const from = offset;
      const flick =
        Math.abs(from) >= WHEEL_FLICK_PX &&
        inertia.lastRate() >= WHEEL_FLICK_SPEED;
      block(inertia.lastTime(), -Math.sign(from), true);
      if (flick) return { type: "commit", direction: from < 0 ? 1 : -1 };
      return { type: "revert", from };
    },
    /** 入力が止まった (WHEEL_IDLE_MS)。 */
    idle(): WheelPanResult {
      if (phase !== "tracking") return NONE;
      const from = offset;
      if (Math.abs(from) >= WHEEL_IDLE_PX) {
        block(inertia.lastTime(), -Math.sign(from));
        return { type: "commit", direction: from < 0 ? 1 : -1 };
      }
      phase = "idle";
      offset = 0;
      return { type: "revert", from };
    },
  };
}

/**
 * 触れた場所が、縦にスクロールできる枠の中か (中身がはみ出している枠)。その中では、
 * 縦の動きはスクロールに使うので、期間の移動にしない。stopAt まで来たら、そこで終える。
 */
export function insideVerticalScroller(
  target: unknown,
  stopAt: Element | null,
): boolean {
  let node =
    typeof target === "object" &&
    target !== null &&
    (target as Node).nodeType === 1
      ? (target as Element)
      : ((target as Node | null)?.parentElement ?? null);
  while (node) {
    if (node.scrollHeight - node.clientHeight > 1) {
      const overflow = getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll") return true;
    }
    if (node === stopAt) return false;
    node = node.parentElement;
  }
  return false;
}
