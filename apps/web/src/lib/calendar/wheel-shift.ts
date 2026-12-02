/**
 * マウスのホイールやタッチパッドの動きで、前後の期間へ移るための判定。
 *
 * 実機 (Windows の Edge、タッチパッドと MX Master) の入力の記録をもとにしている
 * (wheel-recording.fixture.json)。記録から分かったこと:
 * - タッチパッドの 1 回の払いは 0.1 秒ほどで、最初の入力から 100px を超えることもある。
 * - 指を離すと、動いた量が 0 で deltaX が -0 の入力が 1 つ届き、そのあと慣性の入力が
 *   1 コマごとに、だんだん小さくなりながら 2 秒ほど続く。終わりぎわは 1px の入力が
 *   0.05〜0.3 秒おきに届く。
 * - 慣性の途中で次の払いを始めると、間を空けずに、入力が急に大きくなる。
 * - MX Master (なめらかなスクロール) は、1 目盛りが 2〜3px の入力の 1 秒ほどの流れ
 *   (合わせて 100px) として届く。目盛りごとの大きな入力ではない。
 *
 * そこで、流れの始まりから中身を動かし、十分にずれたら 1 つだけ移して、そのあとは
 * 「次の動き」が始まるまで入力を捨てる。次の動きは、長く間が空いたか、動いた量が直前より
 * はっきり増えたことで見分ける。
 *
 * MX Master を勢いよく空回りさせると、300〜2700px の入力が 5〜12 秒続く。途中で処理が詰まると、
 * 入力が間引かれたあとに何回分かがまとまって届く (1 つの入力だけ見ると急に強まったように
 * 見える) ので、1 つずつではなく一定の時間に動いた量の合計で比べる。
 */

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
/**
 * 移した直後のこの間 (ms) は、次の動きを受け付けない。払っている途中 (0.1 秒ほど) で移るので、
 * その続きを次の動きと見ないため。移るときのアニメーション (180ms) より長くしておく。
 */
export const WHEEL_HOLD_MS = 200;
/** 入力がこれだけ途切れたら (ms)、次の入力は新しい動き。慣性の終わりぎわの間 (〜0.3 秒) より長く。 */
export const WHEEL_NEW_GAP_MS = 400;
/** 動いた量を比べる範囲の長さ (ms)。直前のこの長さと、その前のこの長さ (2 つ分) を比べる。 */
export const WHEEL_WINDOW_MS = 150;
/** 指を離した印のあと (タッチパッドの慣性) で比べる範囲の長さ (ms)。 */
export const WHEEL_RELEASED_WINDOW_MS = 100;
/**
 * 直前に動いた量が、その前の何倍になり、かつ何 px 増えたら (前の量と同じだけ。下限
 * WHEEL_RISE_MIN_PX、上限 WHEEL_RISE_PX)、新しい動きと見るか。慣性やホイールの空回りは
 * 弱まっていくので、はっきり強まったら次の動き。
 */
export const WHEEL_RISE_RATIO = 2;
/** 指を離した印の無い流れでの倍率。まとまって届いた入力で 1.6 倍ほどにはなるので、余裕を持たせる。 */
export const WHEEL_RISE_RATIO_UNRELEASED = 3;
export const WHEEL_RISE_PX = 20;
export const WHEEL_RISE_MIN_PX = 6;
/**
 * 流れの中で、これだけ間を空けて (ms) 届いた、これ以上の入力 (px) は、目盛りのあるマウスの
 * 次の 1 目盛り。慣性や空回りの入力は 1 コマごとに届き、間が空くのは終わりぎわの 1px だけ。
 */
export const WHEEL_NOTCH_GAP_MS = 120;
export const WHEEL_NOTCH_PX = 10;
/**
 * 目盛りと見るのは、直前 (WHEEL_WINDOW_MS の 3 倍) の入力が、この入力を含めてこの数までの
 * とき。空回りの途中で入力が途切れただけ (前後に入力が詰まっている) なら、目盛りではない。
 */
export const WHEEL_NOTCH_COUNT = 4;
/** 向きが変わったと見るのに要る、逆向きの入力の続く数。 */
export const WHEEL_REVERSE_COUNT = 2;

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
 * 指を離したときの入力か。Windows の Chromium (WebView2 も) は、タッチパッドから指を離すと、
 * 動いた量が 0 で deltaX が -0 の入力を 1 つ送る。
 */
export function isFingerUp(
  event: Pick<WheelEvent, "deltaX" | "deltaY">,
): boolean {
  return event.deltaY === 0 && Object.is(event.deltaX, -0);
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
  let blockedAt = Number.NEGATIVE_INFINITY;
  let blockedSign = 0;
  let reversed = 0;
  let lastTime = Number.NEGATIVE_INFINITY;
  /** 直前 (WHEEL_WINDOW_MS の 3 倍) の入力。 */
  let recent: { time: number; abs: number }[] = [];
  let lastRate = 0;
  /** 移した (戻した) あとに、指を離した印が届いたか (続く入力は、指を離したあとの慣性)。 */
  let released = false;
  /** 強まったかを見るのに使った、入力の範囲の長さ (ms)。 */
  let roseSpan = 0;

  /** 入力を控え、新しい動きの始まりに見えるかを返す。 */
  const note = (sample: WheelSample) => {
    const abs = Math.abs(sample.delta);
    const gap = sample.time - lastTime;
    recent = recent.filter(
      (entry) => sample.time - entry.time < WHEEL_WINDOW_MS * 3,
    );
    recent.push({ time: sample.time, abs });
    // 直前のある長さに動いた量と、その前、さらにその前の同じ長さに動いた量を比べる。
    // 1 つずつの入力は、揺れたり、何回分かがまとまって届いたりするので、合計で比べる。前の 2 つは
    // 大きいほうを使う (入力が間引かれたあとにまとまって届くことがあり、間引かれたところと
    // 比べると、強まったように見えるため)。
    // 指を離したあとの慣性はなめらかに弱まるので、短い範囲で比べて、次の払いを早く見つける。
    const span = released ? WHEEL_RELEASED_WINDOW_MS : WHEEL_WINDOW_MS;
    let now = 0;
    let before = 0;
    let earlier = 0;
    for (const entry of recent) {
      const age = sample.time - entry.time;
      if (age < span) now += entry.abs;
      else if (age < span * 2) before += entry.abs;
      else if (age < span * 3) earlier += entry.abs;
    }
    const base = Math.max(before, earlier);
    // 増え方は、前が小さいとき (慣性の終わりぎわ) は小さくても見る。
    const rise = Math.max(WHEEL_RISE_MIN_PX, Math.min(base, WHEEL_RISE_PX));
    const ratio = released ? WHEEL_RISE_RATIO : WHEEL_RISE_RATIO_UNRELEASED;
    const rose = now >= base * ratio && now >= base + rise;
    roseSpan = span * 3;
    const sign = Math.sign(sample.delta);
    reversed = blockedSign !== 0 && sign !== blockedSign ? reversed + 1 : 0;
    // 間の詰まった入力で速さが跳ねないよう、間は 8ms を下限にする。
    lastRate = abs / Math.max(gap, 8);
    lastTime = sample.time;
    return {
      /** 流れが途切れたあとの入力か (長い間、または間を空けて届いた目盛り)。 */
      apart:
        sample.notch ||
        gap >= WHEEL_NEW_GAP_MS ||
        (gap >= WHEEL_NOTCH_GAP_MS &&
          abs >= WHEEL_NOTCH_PX &&
          recent.length <= WHEEL_NOTCH_COUNT),
      rose,
      turned: reversed >= WHEEL_REVERSE_COUNT,
    };
  };

  const block = (time: number, sign: number, up = false) => {
    phase = "blocked";
    released = up;
    blockedAt = time;
    blockedSign = sign;
    reversed = 0;
    offset = 0;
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
      note(sample);
      if (phase === "tracking") {
        phase = "idle";
        offset = 0;
      }
    },
    /**
     * 入力を足す。next / prev: 次 / 前の期間までの距離 (px)。そこより先へはずらさない。
     */
    push(sample: WheelSample, next: number, prev: number): WheelPanResult {
      const seen = note(sample);
      if (phase === "blocked") {
        const since = sample.time - blockedAt;
        // 強まったかは、比べる前の範囲が、移したあとの入力だけになってから見る。
        const fresh =
          seen.apart || seen.turned || (seen.rose && since >= roseSpan);
        if (since < WHEEL_HOLD_MS || !fresh) return NONE;
        phase = "idle";
      }
      if (phase === "idle") {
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
    /** タッチパッドから指を離した。このあとに続く慣性は捨てる。 */
    fingerUp(): WheelPanResult {
      if (phase === "blocked") released = true;
      if (phase !== "tracking") return NONE;
      const from = offset;
      const flick =
        Math.abs(from) >= WHEEL_FLICK_PX && lastRate >= WHEEL_FLICK_SPEED;
      block(lastTime, -Math.sign(from), true);
      if (flick) return { type: "commit", direction: from < 0 ? 1 : -1 };
      return { type: "revert", from };
    },
    /** 入力が止まった (WHEEL_IDLE_MS)。 */
    idle(): WheelPanResult {
      if (phase !== "tracking") return NONE;
      const from = offset;
      if (Math.abs(from) >= WHEEL_IDLE_PX) {
        block(lastTime, -Math.sign(from));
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
