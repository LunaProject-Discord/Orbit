import { describe, expect, it } from "vitest";
import { RefreshGate } from "@/lib/refresh-gate";

describe("RefreshGate", () => {
  it("進行中でなければ、取り直しをすぐ始める", () => {
    const gate = new RefreshGate();
    expect(gate.start(false)).toBe(true);
    expect(gate.finish()).toBe(false);
    expect(gate.start(false)).toBe(true);
  });

  it("取り直しの途中の依頼は始めず、終わったあとに 1 回だけやり直させる", () => {
    const gate = new RefreshGate();
    expect(gate.start(false)).toBe(true);
    // 変更通知が続けて届いても、進行中の応答は捨てない。
    expect(gate.start(false)).toBe(false);
    expect(gate.start(false)).toBe(false);
    expect(gate.start(false)).toBe(false);
    expect(gate.finish()).toBe(true);
    expect(gate.start(false)).toBe(true);
    expect(gate.finish()).toBe(false);
  });

  it("表示の切り替え (reset) は、進行中でもすぐ始める", () => {
    const gate = new RefreshGate();
    expect(gate.start(false)).toBe(true);
    expect(gate.start(false)).toBe(false);
    expect(gate.start(true)).toBe(true);
    // 切り替え後の読み込みは最新の内容を返すので、前に覚えたやり直しは要らない。
    expect(gate.finish()).toBe(false);
  });

  it("応答が無いまま止まった読み込みは、待たずに始め直す", () => {
    let now = 0;
    const gate = new RefreshGate(20_000, () => now);
    expect(gate.start(false)).toBe(true);
    now = 19_999;
    expect(gate.start(false)).toBe(false);
    now = 20_000;
    expect(gate.start(false)).toBe(true);
  });

  it("wait は、覚えたやり直しが終わるまで待つ", async () => {
    const gate = new RefreshGate();
    gate.start(false);
    expect(gate.start(false)).toBe(false);
    let done = false;
    void gate.wait().then(() => {
      done = true;
    });
    // 進行中の読み込みが終わっただけでは、まだ終わりにしない (依頼より前の内容かもしれない)。
    expect(gate.finish()).toBe(true);
    await Promise.resolve();
    expect(done).toBe(false);
    gate.start(false);
    expect(gate.finish()).toBe(false);
    await Promise.resolve();
    expect(done).toBe(true);
  });

  it("待っている間に表示を切り替えたら、切り替え後の読み込みが終わったときに待ちを解く", async () => {
    const gate = new RefreshGate();
    gate.start(false);
    gate.start(false);
    let done = false;
    void gate.wait().then(() => {
      done = true;
    });
    gate.start(true);
    expect(gate.finish()).toBe(false);
    await Promise.resolve();
    expect(done).toBe(true);
  });
});
