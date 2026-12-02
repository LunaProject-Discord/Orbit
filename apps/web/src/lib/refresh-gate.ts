/**
 * 一覧の取り直しを 1 本にまとめる門番。
 *
 * サーバーからの変更通知は、メールが 1 通届くだけでも続けて届く (取り込み、未読数、本文の取得、
 * 同期の状態)。そのたびに取り直しを始めて前の応答を捨てていると、応答が通知の間隔より遅い間は
 * いつまでも一覧に反映されない。取り直しの途中で次の依頼が来たら、いまの応答はそのまま反映し、
 * 終わってからもう 1 回だけ取り直す。
 *
 * 表示を切り替えたときの読み込み (reset) は、進行中のものを待たずにすぐ始める
 * (前の応答を捨てるのは呼び出し側)。
 */
export class RefreshGate {
  /** 進行中の読み込みを始めた時刻。無ければ null。 */
  private since: number | null = null;
  private again = false;
  /** 進行中の読み込みが終わったら知らせる相手。 */
  private current: Array<() => void> = [];
  /** 次のやり直しが終わったら知らせる相手。 */
  private next: Array<() => void> = [];

  constructor(
    /** これより長く応答が無い読み込みは、止まったものとして待たずに始め直す。 */
    private readonly stuckMs = 20_000,
    private readonly now: () => number = Date.now,
  ) {}

  /**
   * 読み込みを始めてよいか。false のときは進行中の読み込みがあり、終わったあとに
   * もう一度取り直すよう覚えた (呼び出し側は wait で、その取り直しが終わるのを待てる)。
   */
  start(reset: boolean): boolean {
    if (
      !reset &&
      this.since !== null &&
      this.now() - this.since < this.stuckMs
    ) {
      this.again = true;
      return false;
    }
    this.again = false;
    this.since = this.now();
    // 新しく始めた読み込みは、待っている依頼のどれよりも後の内容を返す。
    this.current.push(...this.next);
    this.next = [];
    return true;
  }

  /** start が false を返したあと、覚えたやり直しが終わるまで待つ。 */
  wait(): Promise<void> {
    return new Promise((resolve) => {
      this.next.push(resolve);
    });
  }

  /**
   * いちばん新しい読み込みが終わった (失敗も含む)。true を返したら、呼び出し側はもう一度取り直す。
   * 追い越された読み込み (reset で捨てたもの) では呼ばない。
   */
  finish(): boolean {
    this.since = null;
    const waiters = this.current;
    this.current = [];
    for (const resolve of waiters) resolve();
    const again = this.again;
    this.again = false;
    if (!again) {
      // やり直しは要らないのに待っている相手はいないはずだが、残っていれば待たせない。
      const rest = this.next;
      this.next = [];
      for (const resolve of rest) resolve();
    }
    return again;
  }
}
