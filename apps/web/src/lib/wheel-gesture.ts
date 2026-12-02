/**
 * トラックパッドの 2 本指の横スクロール (wheel イベント) で行うスワイプの、動きの速さ。
 * 操作を行う位置まで来たあと、指を離して慣性に移った (速さが落ちた) ことを見る。
 * 操作のあとに続く慣性と、次に払った動きの見分けは wheel-inertia.ts で行う。
 *
 * 速さは「動いた量 ÷ 前の動きからの時間」で測る。画面が固まる (別のメールを描く) と、
 * その間の動きはブラウザーが 1 つにまとめて大きな動きとして届けるが、時間で割るので
 * 速さは変わらない。時刻は動きが作られた時刻 (eventTime) を使う。
 */

/** 横の動きがこれだけ途切れたら、そのあとの動きは新しく払い始めたもの (ms)。 */
export const WHEEL_GESTURE_GAP_MS = 100;
/** 控えておく、直前の動きの数。 */
const WINDOW = 5;
/** 操作を決めたあと、速さがいちばん速いときのこれだけに落ちたら、指を離した (慣性) とみなす。 */
const SLOW_DOWN_RATIO = 0.5;

/** まとめて届いた動きとみなす、直前の速さに対する割合。 */
const MERGED_SPEED_RATIO = 0.5;

type Sample = { at: number; dx: number; speed: number };

/** 横の動きの流れ。1 つの枠 (開いているメールの画面など) に 1 つ持つ。 */
export class WheelStream {
  private samples: Sample[] = [];
  private lastAt = Number.NEGATIVE_INFINITY;
  /** いま行っているスワイプでの、いちばん速い速さ。 */
  private peak = 0;

  /**
   * 横の動きを 1 つ加える。at は動きが作られた時刻 (ms)、dx は横の動きの量。
   * 戻り値は、前の動きからの時間 (ms)。
   */
  add(at: number, dx: number): number {
    const gap = at - this.lastAt;
    this.lastAt = at;
    const previous = this.samples.at(-1);
    // 間が空いて見えても、画面が固まっていた間の動きが 1 つにまとめて届いただけなら
    // (時刻は最後の動きのもの)、その間も同じくらいの速さで動き続けている。
    // 新しく払い始めた動きは止まった状態から始まるので、間の長さに比べて小さい。
    const broken =
      gap >= WHEEL_GESTURE_GAP_MS &&
      !(
        previous &&
        Math.sign(previous.dx) === Math.sign(dx) &&
        Math.abs(dx) / gap >= previous.speed * MERGED_SPEED_RATIO
      );
    // 途切れたあとの最初の動きは、時間で割ると遅く見えすぎるので、1 コマ分で割る。
    const interval = broken ? 16 : Math.max(8, gap);
    const speed = Math.abs(dx) / interval;
    if (broken) this.samples = [];
    this.samples.push({ at, dx, speed });
    if (this.samples.length > WINDOW + 3) this.samples.shift();
    this.peak = Math.max(this.peak, speed);
    return gap;
  }

  /** 新しいスワイプを始めた (いちばん速い速さを数え直す)。 */
  begin() {
    this.peak = this.samples.at(-1)?.speed ?? 0;
  }

  /**
   * いまのスワイプで、指を離して慣性に移ったか (速さが十分に落ちた)。
   * 操作を行う位置まで来ていれば、慣性が終わるのを待たずにそこで操作を決める。
   */
  slowedDown(): boolean {
    const last = this.samples.at(-1);
    if (!last) return false;
    return Math.abs(last.dx) < 3 || last.speed < this.peak * SLOW_DOWN_RATIO;
  }
}

/**
 * イベントが作られた時刻 (ms)。iframe の中の文書とは時刻の基準が違うので、
 * それぞれの文書の基準 (timeOrigin) を足して揃える。
 */
export function eventTime(event: Event): number {
  const view = (event as UIEvent).view ?? window;
  const origin = view?.performance?.timeOrigin ?? performance.timeOrigin;
  return origin + event.timeStamp;
}
