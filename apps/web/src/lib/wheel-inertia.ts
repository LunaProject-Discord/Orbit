/**
 * ホイールやタッチパッドの入力の流れで、ひとつの動きを受け付けたあとに続く入力
 * (タッチパッドの慣性、ホイールの空回り) を捨て、「次の動き」が始まったら通すための判定。
 * カレンダーの期間の移動 (calendar/wheel-shift.ts) と、メールのスワイプで使う。
 *
 * 実機 (Windows の Edge、タッチパッドと MX Master) の入力の記録をもとにしている
 * (calendar/wheel-recording.fixture.json)。記録から分かったこと:
 * - タッチパッドの 1 回の払いは 0.1 秒ほどで、最初の入力から 100px を超えることもある。
 * - 指を離すと、動いた量が 0 で deltaX が -0 の入力が 1 つ届き、そのあと慣性の入力が
 *   1 コマごとに、だんだん小さくなりながら 2 秒ほど続く。終わりぎわは 1px の入力が
 *   0.05〜0.3 秒おきに届く。
 * - 慣性の途中で次の払いを始めると、間を空けずに、入力が急に大きくなる。
 * - MX Master (なめらかなスクロール) は、1 目盛りが 2〜3px の入力の 1 秒ほどの流れ
 *   (合わせて 100px) として届く。目盛りごとの大きな入力ではない。
 * - MX Master を勢いよく空回りさせると、300〜2700px の入力が 5〜12 秒続く。途中で処理が
 *   詰まると、入力が間引かれたあとに何回分かがまとまって届く (1 つの入力だけ見ると急に
 *   強まったように見える) ので、1 つずつではなく一定の時間に動いた量の合計で比べる。
 *
 * 次の動きは、長く間が空いたか、動いた量が直前よりはっきり増えたか、向きが変わったことで
 * 見分ける。
 */

/**
 * 受け付けた直後のこの間 (ms) は、次の動きを受け付けない。払っている途中 (0.1 秒ほど) で
 * 受け付けるので、その続きを次の動きと見ないため。
 */
export const WHEEL_HOLD_MS = 200;
/**
 * 払い終わってから (動きが弱まってから) 受け付けたときの、次の動きを受け付けない間 (ms)。
 * 指を離した印が届いていれば、払っている途中の続きは無いので 0。
 */
export function settledHoldMs(lifted: boolean): number {
  return lifted ? 0 : WHEEL_HOLD_MS / 2;
}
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
/**
 * 指を離したあとの慣性の途中で、1 つの入力が直前のいちばん大きい入力より何 px 増えたら (その入力と
 * 同じだけ。下限 WHEEL_JUMP_MIN_PX、上限 WHEEL_JUMP_PX)、次の払いと見るか (速さは
 * WHEEL_RISE_RATIO 倍)。
 */
export const WHEEL_JUMP_PX = 10;
export const WHEEL_JUMP_MIN_PX = 3;
/**
 * 慣性を捨てている間に指を離した印が届いたとき、その直前のこの間 (ms) に入力があり、
 * この長さ (ms) の間に WHEEL_LIFT_PX 以上動いていたら、払ったと見る。
 * 記録では、指を離した印は、最後の入力の 0〜16ms あとに届く。
 */
export const WHEEL_LIFT_GAP_MS = 30;
export const WHEEL_LIFT_WINDOW_MS = 80;
export const WHEEL_LIFT_PX = 32;
/**
 * 指を離したあとの慣性で、これ以上の間 (ms) を空けて届いた入力が、直前と同じくらいの速さ
 * (WHEEL_MERGED_MIN〜MAX 倍) なら、画面が固まっていた間の入力が 1 つにまとめて届いたもの
 * (Chromium は、処理が追いつかない間の入力を合わせて、最後の時刻で 1 つにして届ける)。
 * 新しい動きとは見ず、その間に 1 コマずつ届いたものとして控える。
 */
export const WHEEL_MERGED_GAP_MS = 48;
export const WHEEL_MERGED_MIN = 0.25;
export const WHEEL_MERGED_MAX = 1.5;
/**
 * 慣性や空回りの途中 (この px 以上で動いている) で、入力が WHEEL_NOTCH_GAP_MS 以上途切れ、
 * まとめて届いた入力でもなければ、指を置いて止めたあとの新しい動き。慣性の入力は 1 コマごとに
 * 届き、間が空くのは終わりぎわの 1px だけ。
 */
export const WHEEL_BREAK_PX = 3;
/** 1 コマの長さ (ms)。 */
const FRAME_MS = 16;
/** 向きが変わったと見るのに要る、逆向きの入力の続く数。 */
export const WHEEL_REVERSE_COUNT = 2;

export type WheelInput = {
  /** 動かした量 (px)。 */
  delta: number;
  /** 入力の時刻 (ms)。 */
  time: number;
  /** 目盛りのあるホイールの入力か (1 つの入力が 1 つの動き)。 */
  notch: boolean;
};

/**
 * 指を離したときの入力か。Windows の Chromium (WebView2 も) は、タッチパッドから指を離すと、
 * 動いた量が 0 で deltaX が -0 の入力を 1 つ送る。
 */
export function isFingerUp(
  event: Pick<WheelEvent, "deltaX" | "deltaY">,
): boolean {
  return event.deltaY === 0 && Object.is(event.deltaX, -0);
}

/**
 * 入力の流れを控え、受け付けたあとの続きを捨てる。受け付けた (または取りやめた) ときに
 * block を呼び、そのあとの入力は accept が true を返すまで捨てる。
 */
export function createWheelInertia() {
  let blocked = false;
  let blockedAt = Number.NEGATIVE_INFINITY;
  let blockedSign = 0;
  let reversed = 0;
  let lastTime = Number.NEGATIVE_INFINITY;
  /** 直前 (WHEEL_WINDOW_MS の 3 倍) の入力。 */
  let recent: { time: number; abs: number; rate: number }[] = [];
  let lastRate = 0;
  let lastAbs = 0;
  let lastSign = 0;
  /** 続けて強まった入力の数と、強まり始める前の直前 (WHEEL_RELEASED_WINDOW_MS) のいちばん大きい入力。 */
  let climb = 0;
  let climbBase = 0;
  let lastStep = 0;
  /** 捨てている間に、指を離した印が届いたか (続く入力は、指を離したあとの慣性)。 */
  let released = false;

  /** 入力を控え、新しい動きの始まりに見えるかを返す。 */
  const note = (input: WheelInput) => {
    const abs = Math.abs(input.delta);
    const gap = input.time - lastTime;
    recent = recent.filter(
      (entry) => input.time - entry.time < WHEEL_WINDOW_MS * 3,
    );
    // 間の詰まった入力で速さが跳ねないよう、間は 8ms を下限にする。
    const rate = abs / Math.max(gap, 8);
    const sign = Math.sign(input.delta);
    /** 直前と同じ向き、同じくらいの速さ (間が空いていれば、まとめて届いた入力)。 */
    const steady =
      sign === lastSign &&
      rate >= lastRate * WHEEL_MERGED_MIN &&
      rate <= lastRate * WHEEL_MERGED_MAX;
    const merged = released && gap >= WHEEL_MERGED_GAP_MS && steady;
    const broke =
      gap >= WHEEL_NOTCH_GAP_MS && lastAbs >= WHEEL_BREAK_PX && !steady;
    // 指を離したあとの慣性は、1 コマごとに、なめらかに弱まりながら届く。直前
    // (WHEEL_RELEASED_WINDOW_MS) のいちばん速い入力よりはっきり速ければ、指を置き直して払った
    // 動き。合計で比べるより早く、弱い払いでも見つかる。
    let topRate = 0;
    let topAbs = 0;
    for (const entry of recent) {
      if (input.time - entry.time >= WHEEL_RELEASED_WINDOW_MS) continue;
      topRate = Math.max(topRate, entry.rate);
      topAbs = Math.max(topAbs, entry.abs);
    }
    // 払い始めは、数コマかけて強まる。1 コマあたりの量が強まり続けて、強まる前のいちばん大きい
    // 入力の 2 倍を超えたら、次の払い (1 コマ目の間が詰まっていると、速さが跳ねて次のコマと
    // 比べられないため)。間を空けて届いた入力は、1 コマあたりに直して比べる。
    const step = (abs * FRAME_MS) / Math.max(gap, FRAME_MS);
    if (step > lastStep && sign === lastSign && gap < WHEEL_NOTCH_GAP_MS) {
      if (climb === 0) climbBase = topAbs;
      climb++;
    } else {
      climb = 0;
    }
    const jumped =
      released &&
      !merged &&
      ((rate >= topRate * WHEEL_RISE_RATIO &&
        abs >=
          topAbs +
            Math.max(WHEEL_JUMP_MIN_PX, Math.min(topAbs, WHEEL_JUMP_PX))) ||
        (climb >= 2 && step >= climbBase * 2 + WHEEL_JUMP_MIN_PX));
    if (merged) {
      // まとめて届いた入力は、その間に 1 コマずつ届いたものとして控える。
      const frames = Math.max(1, Math.round(gap / FRAME_MS));
      for (let index = frames - 1; index >= 0; index--) {
        const time = input.time - index * FRAME_MS;
        if (input.time - time < WHEEL_WINDOW_MS * 3) {
          recent.push({ time, abs: abs / frames, rate });
        }
      }
    } else {
      recent.push({ time: input.time, abs, rate });
    }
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
      const age = input.time - entry.time;
      if (age < span) now += entry.abs;
      else if (age < span * 2) before += entry.abs;
      else if (age < span * 3) earlier += entry.abs;
    }
    const base = Math.max(before, earlier);
    // 増え方は、前が小さいとき (慣性の終わりぎわ) は小さくても見る。
    const rise = Math.max(WHEEL_RISE_MIN_PX, Math.min(base, WHEEL_RISE_PX));
    const ratio = released ? WHEEL_RISE_RATIO : WHEEL_RISE_RATIO_UNRELEASED;
    // 強まったかは、比べる前の範囲が、受け付けたあとの入力だけになってから見る。
    const rose =
      now >= base * ratio &&
      now >= base + rise &&
      input.time - blockedAt >= span * 3;
    reversed = blockedSign !== 0 && sign !== blockedSign ? reversed + 1 : 0;
    lastRate = rate;
    lastAbs = abs;
    lastStep = step;
    lastSign = sign;
    lastTime = input.time;
    /** 流れが途切れたあとの入力か (長い間、または間を空けて届いた目盛り)。 */
    const apart =
      !merged &&
      (input.notch ||
        broke ||
        gap >= WHEEL_NEW_GAP_MS ||
        (gap >= WHEEL_NOTCH_GAP_MS &&
          abs >= WHEEL_NOTCH_PX &&
          recent.length <= WHEEL_NOTCH_COUNT));
    return apart || rose || jumped || reversed >= WHEEL_REVERSE_COUNT;
  };

  /** 受け付けた直後に、次の動きを受け付けない間 (ms)。 */
  let hold = WHEEL_HOLD_MS;
  const block = (
    time: number,
    sign: number,
    up = false,
    holdMs = WHEEL_HOLD_MS,
  ) => {
    blocked = true;
    released = up;
    hold = holdMs;
    blockedAt = time;
    blockedSign = sign;
    reversed = 0;
  };

  return {
    /** 受け付けたあとの続きを捨てているか。 */
    isBlocked() {
      return blocked;
    },
    /** 最後の入力の時刻 (ms)。 */
    lastTime() {
      return lastTime;
    },
    /** 最後の入力の速さ (px/ms)。 */
    lastRate() {
      return lastRate;
    },
    /**
     * 入力を控え、通してよいかを返す。捨てている間は、次の動きが始まったら捨てるのをやめて
     * true を返す。
     */
    accept(input: WheelInput): boolean {
      const fresh = note(input);
      if (!blocked) return true;
      if (input.time - blockedAt < hold || !fresh) return false;
      blocked = false;
      return true;
    },
    /**
     * 動きを受け付けた (取りやめた)。このあとの続きを捨てる。time: その時刻、sign: その動きの
     * 入力の向き (delta の符号)、up: もう指を離しているか (続く入力は慣性)、holdMs: 次の動きを
     * 受け付けない間 (払っている途中で受け付けたときは、その続きを捨てるため WHEEL_HOLD_MS)。
     */
    block,
    /**
     * タッチパッドから指を離した印が届いた (time: その時刻)。捨てている間に届いたら、続く入力は
     * 慣性。
     *
     * 慣性を捨てている間にもう一度届いたら、その間に指を置いて離している。強い慣性の途中の
     * 軽い払いは、入力の強まりでは見つからない (慣性のほうが強い) ので、ここで拾う: 離す直前まで
     * 動かしていたら、払ったと見て、その向き (delta の符号) を返す (そこで受け付けたことにする)。
     * 指を置いて慣性を止めただけなら、離す前の入力は途切れているので、0 を返す。
     */
    fingerUp(time = lastTime): number {
      if (!blocked) return 0;
      const again = released;
      released = true;
      if (!again || time - blockedAt < hold) return 0;
      if (time - lastTime > WHEEL_LIFT_GAP_MS || lastSign === 0) return 0;
      let moved = 0;
      for (const entry of recent) {
        if (time - entry.time < WHEEL_LIFT_WINDOW_MS) moved += entry.abs;
      }
      if (moved < WHEEL_LIFT_PX) return 0;
      const sign = lastSign;
      block(time, sign, true);
      return sign;
    },
  };
}
