/**
 * マウスのホイールやタッチパッドの動きで、前後の期間へ移るための判定。
 *
 * タッチパッドは、指を離したあとも「慣性」の入力がしばらく続く (だんだん小さくなりながら
 * 1 秒ほど)。期間を 1 つ移したあと、その続きでさらに移ってしまわないように、移した直後は
 * 慣性の続きを捨て、次の動き (間が空いた、動きが大きくなった、向きが変わった) から受け付ける。
 */

/** これより間が空いた入力は、新しい動きとして受け付ける (ms)。慣性の入力は 1 コマごとに届く。 */
export const WHEEL_GAP_MS = 70;
/**
 * 期間を移した直後のこの間 (ms) は、間が空いただけの入力を新しい動きとして受け付けない。
 * 移した直後は画面の描き直しで入力の処理が遅れ、慣性の続きでも間が空いて (何回分かがまとまって
 * 大きく) 見えることがあるため。間を空けて届いた大きな入力 (マウスのホイールの 1 目盛り、
 * WHEEL_NOTCH_PX 以上) で移した直後だけは、次の 1 目盛りを受け付ける。
 */
export const WHEEL_HOLD_MS = 450;
export const WHEEL_NOTCH_PX = 50;
/**
 * 期間を移した直後のこの間 (ms) は、動きが大きくなっても新しい動きとして受け付けない。
 * タッチパッドは指を動かしている途中 (まだ速くなっていく途中) で移ることが多く、その続きを
 * 新しい動きと見ると、1 回の動きで何回も移ってしまう。
 */
export const WHEEL_RISE_HOLD_MS = 300;
/** 動きが大きくなったかを、この間 (ms) のいちばん小さい入力と比べる。 */
export const WHEEL_RISE_WINDOW_MS = 100;
/**
 * 直前のいちばん小さい入力の何倍になり、かつ何 px 増えたら、新しい動きとして受け付けるか。
 * 慣性はだんだん小さくなるが、揺れたり 2〜3 回分がまとまって届いたりするので、少し増えた
 * だけでは新しい動きにしない。
 */
export const WHEEL_RISE_RATIO = 3;
export const WHEEL_RISE_PX = 30;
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

/**
 * 画面が固まっていた (描き直しなどで、この間 (ms) 以上コマが進まなかった) と見る長さ。
 * 固まっている間の入力は、あとから 1 つにまとまって届く (間が空き、量も大きく見える)。
 */
export const WHEEL_STALL_MS = 50;
/** 向きが変わったと見るのに要る、逆向きの入力の続く数 (指を離すときの小さな逆向きを除く)。 */
export const WHEEL_REVERSE_COUNT = 2;

/** 期間を移した直後の、慣性の続きを捨てる門。 */
export function createWheelGate() {
  let closed = false;
  let lastSign = 0;
  let lastTime = Number.NEGATIVE_INFINITY;
  let closedAt = Number.NEGATIVE_INFINITY;
  /** 閉じたときの向き。 */
  let closedSign = 0;
  /** 閉じたあと、逆向きの入力が続いた数。 */
  let reversed = 0;
  /** 最後の入力が、間を空けて届いた大きな入力 (マウスのホイールの 1 目盛り) だったか。 */
  let lastIsolated = false;
  /** 閉じたきっかけが、マウスのホイールの 1 目盛りだったか。 */
  let closedByNotch = false;
  /** 直近 (WHEEL_RISE_WINDOW_MS) の入力の大きさ。 */
  let recent: { time: number; abs: number }[] = [];
  return {
    /**
     * 期間を移したときに呼ぶ。次の動きが始まるまで、入力を受け付けない。
     * 移る動きが終わって中身を描き直すときにも呼び、待つ時間をそこから数え直す。
     */
    close() {
      if (!closed) {
        closedByNotch = lastIsolated;
        closedSign = lastSign;
      }
      closed = true;
      closedAt = lastTime;
      reversed = 0;
    },
    /** 閉じているか。 */
    isClosed() {
      return closed;
    },
    /**
     * この入力を使ってよいか。慣性の続きなら false。
     * stalled: この入力の前に画面が固まっていたか (まとまって届いた入力は、新しい動きと見ない)。
     */
    accepts(sample: WheelSample, stalled = false): boolean {
      const abs = Math.abs(sample.delta);
      const sign = Math.sign(sample.delta);
      const gap = sample.time - lastTime > WHEEL_GAP_MS;
      const sinceClose = sample.time - closedAt;
      recent = recent.filter(
        (entry) => sample.time - entry.time <= WHEEL_RISE_WINDOW_MS,
      );
      const low = recent.reduce(
        (min, entry) => Math.min(min, entry.abs),
        Number.POSITIVE_INFINITY,
      );
      const rose =
        !stalled &&
        sinceClose > WHEEL_RISE_HOLD_MS &&
        abs >= low * WHEEL_RISE_RATIO &&
        abs >= low + WHEEL_RISE_PX;
      reversed = closedSign !== 0 && sign !== closedSign ? reversed + 1 : 0;
      const fresh =
        sample.notch ||
        (gap &&
          ((!stalled && sinceClose > WHEEL_HOLD_MS) ||
            (closedByNotch && abs >= WHEEL_NOTCH_PX))) ||
        rose ||
        reversed >= WHEEL_REVERSE_COUNT;
      lastIsolated = sample.notch || (gap && abs >= WHEEL_NOTCH_PX);
      lastSign = sign;
      lastTime = sample.time;
      // まとまって届いた入力は量が大きいので、大きくなったかの比べる相手にしない。
      if (!stalled) recent.push({ time: sample.time, abs });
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
    /** これ以上は移らないよう、門を閉じ直す (移る動きが終わって中身を描き直すとき)。 */
    hold() {
      if (gate.isClosed()) gate.close();
    },
    isClosed() {
      return gate.isClosed();
    },
    push(sample: WheelSample, stalled = false): 1 | -1 | null {
      if (!gate.accepts(sample, stalled)) return null;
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
