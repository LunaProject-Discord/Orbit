/**
 * マウスのホイールやタッチパッドの動きで、前後の期間へ移るための判定。
 *
 * タッチパッドは、指を離したあとも「慣性」の入力がしばらく続く (だんだん小さくなりながら
 * 1 秒ほど)。期間を 1 つ移したあと、その続きでさらに移ってしまわないように、移した直後は
 * 慣性の続きを捨て、次の動き (間が空いた、動きが大きくなった、向きが変わった) から受け付ける。
 */

/** これより間が空いた入力は、新しい動きとして受け付ける (ms)。慣性の入力は 1 コマごとに届く。 */
export const WHEEL_GAP_MS = 70;
/** 前の入力よりこれ以上大きくなったら、新しい動きとして受け付ける (px)。慣性は小さくなっていく。 */
export const WHEEL_RISE = 4;
/**
 * 期間を移した直後のこの間 (ms) は、間が空いただけの小さな入力を新しい動きとして受け付けない。
 * 移した直後は画面の描き直しで入力の処理が遅れ、慣性の続きでも間が空いて見えることがあるため。
 * マウスのホイールの 1 目盛りのような大きな入力 (WHEEL_NOTCH_PX 以上) は受け付ける。
 */
export const WHEEL_HOLD_MS = 450;
export const WHEEL_NOTCH_PX = 50;
/** 行単位の入力 (マウスのホイールの 1 目盛り) を px に直すときの 1 行の高さ。 */
export const WHEEL_LINE_PX = 40;
/** 段階的に移る表示で、これだけ動かしたら 1 つ移る (px)。 */
export const WHEEL_STEP_PX = 60;
/** これより間が空いたら、ためていた動きを捨てる (ms)。 */
const WHEEL_STALE_MS = 200;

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

/** 期間を移した直後の、慣性の続きを捨てる門。 */
export function createWheelGate() {
  let closed = false;
  let lastAbs = 0;
  let lastSign = 0;
  let lastTime = Number.NEGATIVE_INFINITY;
  let closedAt = Number.NEGATIVE_INFINITY;
  return {
    /** 期間を移したときに呼ぶ。次の動きが始まるまで、入力を受け付けない。 */
    close() {
      closed = true;
      closedAt = lastTime;
    },
    /** この入力を使ってよいか。慣性の続きなら false。 */
    accepts(sample: WheelSample): boolean {
      const abs = Math.abs(sample.delta);
      const sign = Math.sign(sample.delta);
      const fresh =
        sample.notch ||
        (sample.time - lastTime > WHEEL_GAP_MS &&
          (sample.time - closedAt > WHEEL_HOLD_MS || abs >= WHEEL_NOTCH_PX)) ||
        abs > lastAbs + WHEEL_RISE ||
        (lastSign !== 0 && sign !== lastSign);
      lastAbs = abs;
      lastSign = sign;
      lastTime = sample.time;
      if (!closed) return true;
      if (!fresh) return false;
      closed = false;
      return true;
    },
  };
}

/**
 * 段階的に移る表示 (前後の期間を描いていない表示) 用。動きをためて、十分にたまったら
 * 移る向き (1: 次、-1: 前) を返す。
 */
export function createWheelStepper(threshold = WHEEL_STEP_PX) {
  const gate = createWheelGate();
  let total = 0;
  let totalTime = Number.NEGATIVE_INFINITY;
  return {
    push(sample: WheelSample): 1 | -1 | null {
      if (!gate.accepts(sample)) return null;
      if (sample.time - totalTime > WHEEL_STALE_MS) total = 0;
      totalTime = sample.time;
      total += sample.delta;
      if (!sample.notch && Math.abs(total) < threshold) return null;
      const direction = total > 0 ? 1 : -1;
      total = 0;
      gate.close();
      return direction;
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
