import { WheelGestures } from "wheel-gestures";

/**
 * マウスのホイールやタッチパッドの動きで、前後の期間へ移るための判定。
 *
 * タッチパッドは、指を離したあとも「慣性」の入力がしばらく続く (だんだん小さくなりながら
 * 1 秒ほど)。期間を 1 つ移したあと、その続きでさらに移ってしまわないように、移した直後は
 * 慣性の続きを捨て、次の動き (間が空いた、動きが大きくなった、向きが変わった) から受け付ける。
 */

/**
 * これより間が空いた入力は、新しい動きとして受け付ける (ms)。慣性の入力は 1 コマごとに届く。
 * 慣性の途中で指を置くと慣性は止まり、動かし始めるまで入力が途切れる。
 */
export const WHEEL_GAP_MS = 40;
/**
 * 期間を移した直後のこの間 (ms) は、間が空いた入力も、勢いが増した入力も、新しい動きとして
 * 受け付けない。タッチパッドは指を動かしている途中 (まだ速くなっていく途中) で移ることが多く、
 * その続きを新しい動きと見ると、1 回の動きで何回も移ってしまう。
 * 間を空けて届いた大きな入力 (マウスのホイールの 1 目盛り、WHEEL_NOTCH_PX 以上) で移した
 * 直後だけは、次の 1 目盛りを受け付ける。
 */
export const WHEEL_HOLD_MS = 250;
/**
 * 指を離したところ (慣性に変わった、入力が止まった) で動きを終えたあとの、同じ待ち時間 (ms)。
 * 指はもう離れているので、短くてよい。
 */
export const WHEEL_RELEASE_HOLD_MS = 100;
export const WHEEL_NOTCH_PX = 50;
/**
 * 勢い (この間 (ms) に動いた量の合計) で、慣性の続きか新しい動きかを見分ける。1 つずつの
 * 入力の大きさは、揺れたり何回分かがまとまったりするが、合計はならされる。
 */
export const WHEEL_LEVEL_WINDOW_MS = 48;
/**
 * 勢いが、移したあとのいちばん弱かったときの何倍になり、かつ何 px 増えたら、新しい動きとして
 * 受け付けるか。慣性は弱まる一方なので、はっきり強まったら指を置き直して払った動き
 * (慣性が残っている間でも、次の動きを受け付ける)。
 */
export const WHEEL_RISE_RATIO = 2.5;
export const WHEEL_RISE_PX = 40;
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
  /** 閉じた直後の、新しい動きを受け付けない時間 (ms)。 */
  let holdMs = WHEEL_HOLD_MS;
  /** 閉じたときの向き。 */
  let closedSign = 0;
  /** 閉じたあと、逆向きの入力が続いた数。 */
  let reversed = 0;
  /** 最後の入力が、間を空けて届いた大きな入力 (マウスのホイールの 1 目盛り) だったか。 */
  let lastIsolated = false;
  /** 閉じたきっかけが、マウスのホイールの 1 目盛りだったか。 */
  let closedByNotch = false;
  /** 直近 (WHEEL_LEVEL_WINDOW_MS) の入力。合計が、いまの勢い。 */
  let recent: { time: number; abs: number }[] = [];
  /** 途切れずに続いている入力の、最初の時刻 (勢いを測れるのは、ここから窓 1 つ分が過ぎてから)。 */
  let streamStart = Number.NEGATIVE_INFINITY;
  /** 閉じたあとの、いちばん弱かった勢い。 */
  let trough = Number.POSITIVE_INFINITY;
  return {
    /**
     * 期間を移したときに呼ぶ。次の動きが始まるまで、入力を受け付けない。
     * 閉じている間にもう一度呼ぶと、待つ時間をそこから数え直す。
     * hold: 閉じた直後の、新しい動きを受け付けない時間 (ms)。
     */
    close(hold = WHEEL_HOLD_MS) {
      holdMs = hold;
      if (!closed) {
        closedByNotch = lastIsolated;
        closedSign = lastSign;
      }
      closed = true;
      closedAt = lastTime;
      reversed = 0;
      trough = Number.POSITIVE_INFINITY;
    },
    /** 閉じているか。 */
    isClosed() {
      return closed;
    },
    /**
     * この入力を使ってよいか。慣性の続きなら false。
     * stalled: この入力の前に画面が固まっていたか (まとまって届いた入力は、新しい動きと見ない)。
     * quiet: 前の入力のあと、入力の無いコマが続いていたか。コマが遅いだけで入力の間が空いた
     * (慣性は 1 コマに 1 つ届く) のを、手を止めた間と見ないため。分からなければ true。
     */
    accepts(sample: WheelSample, stalled = false, quiet = true): boolean {
      const abs = Math.abs(sample.delta);
      const sign = Math.sign(sample.delta);
      const gap = sample.time - lastTime > WHEEL_GAP_MS;
      const held = sample.time - closedAt <= holdMs;
      if (gap || stalled) {
        // 途切れたら、勢いを測り直す。まとまって届いた入力は量が大きいので、数に入れない。
        recent = [];
        streamStart = sample.time;
        if (stalled) trough = Number.POSITIVE_INFINITY;
      }
      if (!stalled) recent.push({ time: sample.time, abs });
      recent = recent.filter(
        (entry) => sample.time - entry.time < WHEEL_LEVEL_WINDOW_MS,
      );
      const level = recent.reduce((sum, entry) => sum + entry.abs, 0);
      const measurable =
        !stalled && sample.time - streamStart >= WHEEL_LEVEL_WINDOW_MS;
      const rose =
        measurable &&
        !held &&
        level >= trough * WHEEL_RISE_RATIO &&
        level >= trough + WHEEL_RISE_PX;
      if (measurable && !held) trough = Math.min(trough, level);
      reversed = closedSign !== 0 && sign !== closedSign ? reversed + 1 : 0;
      const fresh =
        sample.notch ||
        (gap &&
          ((!stalled && quiet && !held) ||
            (closedByNotch && abs >= WHEEL_NOTCH_PX))) ||
        rose ||
        reversed >= WHEEL_REVERSE_COUNT;
      lastIsolated = sample.notch || (gap && abs >= WHEEL_NOTCH_PX);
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
 * 指を離したときの入力か。Windows の Chromium (WebView2 も) は、タッチパッドから指を離すと、
 * 動いた量が 0 で deltaX が -0 の入力を 1 つ送る (wheel-gestures が見ているのと同じ印)。
 */
export function isFingerUp(
  event: Pick<WheelEvent, "deltaX" | "deltaY">,
): boolean {
  return event.deltaY === 0 && Object.is(event.deltaX, -0);
}

/**
 * タッチパッドの 1 回の動きを追って、指を離したあとの慣性に変わったかと、いまの速さを見る
 * (wheel-gestures に任せる)。動きごとに作り直す。
 */
export function createWheelMotion(axis: "x" | "y") {
  const index = axis === "x" ? 0 : 1;
  let momentum = false;
  let velocity = 0;
  const gestures = WheelGestures({
    preventWheelAction: false,
    reverseSign: false,
  });
  gestures.on("wheel", (state) => {
    // 入力が途切れたあとの知らせ (isEnding) では、速さを変えない。
    if (state.isEnding) return;
    momentum = state.isMomentum;
    velocity = state.axisVelocity[index];
  });
  return {
    /** 入力を足す。momentum: 慣性に変わったか。velocity: いまの速さ (px/ms。下・右が正)。 */
    push(sample: WheelSample): { momentum: boolean; velocity: number } {
      gestures.feedWheel({
        deltaMode: 0,
        deltaX: index === 0 ? sample.delta : 0,
        deltaY: index === 1 ? sample.delta : 0,
        timeStamp: sample.time,
      });
      return { momentum, velocity };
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
    push(sample: WheelSample, stalled = false, quiet = true): 1 | -1 | null {
      if (!gate.accepts(sample, stalled, quiet)) return null;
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
