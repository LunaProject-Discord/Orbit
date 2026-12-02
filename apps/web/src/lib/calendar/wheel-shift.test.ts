import { describe, expect, it } from "vitest";
import {
  createWheelGate,
  createWheelMotion,
  createWheelStepper,
  isFingerUp,
  WHEEL_RELEASE_HOLD_MS,
  wheelAxis,
  wheelSample,
} from "@/lib/calendar/wheel-shift";

const px = (delta: number, time: number) => ({ delta, time, notch: false });

describe("wheelSample", () => {
  it("px の入力はそのまま、行単位の入力は目盛りとして px に直す", () => {
    expect(
      wheelSample(
        { deltaX: 0, deltaY: 12, deltaMode: 0, timeStamp: 5, shiftKey: false },
        "y",
      ),
    ).toEqual({ delta: 12, time: 5, notch: false });
    expect(
      wheelSample(
        { deltaX: 0, deltaY: -3, deltaMode: 1, timeStamp: 5, shiftKey: false },
        "y",
      ),
    ).toEqual({ delta: -120, time: 5, notch: true });
  });
  it("その向きに動いていなければ null", () => {
    expect(
      wheelSample(
        { deltaX: 0, deltaY: 12, deltaMode: 0, timeStamp: 5, shiftKey: false },
        "x",
      ),
    ).toBeNull();
  });
});

describe("wheelAxis", () => {
  it("大きく動いた向きを返す (同じなら縦)", () => {
    expect(wheelAxis({ deltaX: 10, deltaY: 3, shiftKey: false })).toBe("x");
    expect(wheelAxis({ deltaX: 3, deltaY: 10, shiftKey: false })).toBe("y");
    expect(wheelAxis({ deltaX: 5, deltaY: 5, shiftKey: false })).toBe("y");
  });
  it("Shift を押しながらの縦のホイールは横として扱う", () => {
    const event = {
      deltaX: 0,
      deltaY: 100,
      deltaMode: 0,
      timeStamp: 1,
      shiftKey: true,
    };
    expect(wheelAxis(event)).toBe("x");
    expect(wheelSample(event, "x")).toEqual({
      delta: 100,
      time: 1,
      notch: false,
    });
    expect(wheelSample(event, "y")).toBeNull();
  });
});

/** 1 コマ (16ms) ごとの入力を順に流し、門が開いた (受け付けた) 入力の番号を返す。 */
function feed(
  gate: ReturnType<typeof createWheelGate>,
  deltas: number[],
  start: number,
): { opened: number[]; end: number } {
  const opened: number[] = [];
  let time = start;
  deltas.forEach((delta, index) => {
    time += 16;
    if (gate.accepts(px(delta, time))) opened.push(index);
  });
  return { opened, end: time };
}

/** 慣性 (from から、1 コマごとに rate 倍に弱まっていく)。 */
function inertia(from: number, until = 1, rate = 0.94): number[] {
  const deltas: number[] = [];
  for (let delta = from; delta > until; delta *= rate) deltas.push(delta);
  return deltas;
}

describe("createWheelGate", () => {
  it("閉じるまでは、どの入力も受け付ける", () => {
    const gate = createWheelGate();
    expect(gate.accepts(px(30, 0))).toBe(true);
    expect(gate.accepts(px(20, 16))).toBe(true);
  });
  it("閉じたあとは、弱まっていく慣性の続きを最後まで捨てる (揺れや、まとまった入力があっても)", () => {
    const gate = createWheelGate();
    const start = feed(gate, [2, 6, 15, 30, 55], 0);
    gate.close();
    // まだ速くなっていく指の動き、そのあとの慣性。
    const rest = [90, 120, 140, 130, ...inertia(120)].map((delta, index) =>
      index % 7 === 3 ? delta * 2 : index % 5 === 0 ? delta * 0.6 : delta,
    );
    expect(feed(gate, rest, start.end).opened).toEqual([]);
  });
  it("1 コマの入力が大小 2 つに分かれて届いても、慣性の続きとして扱う", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    let time = 0;
    let opened = 0;
    for (const delta of inertia(70, 4, 0.96)) {
      time += 16;
      if (gate.accepts(px(delta * 0.15, time))) opened += 1;
      if (gate.accepts(px(delta * 0.85, time + 1))) opened += 1;
    }
    expect(opened).toBe(0);
  });
  it("慣性が残っている間でも、指を置き直して払ったら受け付ける (入力が途切れない場合)", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    // 慣性がまだ強いうちに (1 コマ 30px ほど)、指を置いて止め、すぐ払う。
    const first = feed(gate, inertia(90, 30, 0.95), 0);
    expect(first.opened).toEqual([]);
    expect(first.end).toBeGreaterThan(250);
    const second = feed(gate, [3, 1, 2, 8, 20, 45, 80, 110], first.end);
    expect(second.opened.length).toBeGreaterThan(0);
    // 払い始めの小さな入力では開かず、勢いが付いてから開く。
    expect(second.opened[0]).toBeGreaterThanOrEqual(4);
  });
  it("慣性が残っている間でも、指を置いて入力が途切れたあとの動きは受け付ける", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    const first = feed(gate, inertia(90, 30, 0.95), 0);
    expect(first.opened).toEqual([]);
    // 指を置いて 60ms 途切れ、動かし始める。
    expect(gate.accepts(px(4, first.end + 60))).toBe(true);
    expect(gate.accepts(px(12, first.end + 76))).toBe(true);
  });
  it("閉じた直後は、間が空いた入力も、勢いが増した入力も受け付けない", () => {
    const gate = createWheelGate();
    gate.accepts(px(20, 0));
    gate.accepts(px(60, 16));
    gate.close();
    expect(gate.accepts(px(33, 160))).toBe(false);
    expect(gate.accepts(px(30, 176))).toBe(false);
    // マウスのホイールの 1 目盛りで閉じたときは、直後の 1 目盛りを受け付ける。
    const mouse = createWheelGate();
    mouse.accepts(px(100, 0));
    mouse.close();
    expect(mouse.accepts(px(100, 160))).toBe(true);
  });
  it("向きが変わったら、新しい動きとして受け付ける (1 つだけの小さな逆向きは除く)", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    // 指を離すときに 1 つだけ混ざる逆向きでは開かず、続く慣性も捨てる。
    expect(gate.accepts(px(-1, 16))).toBe(false);
    expect(gate.accepts(px(60, 32))).toBe(false);
    // 逆向きが続いたら、新しい動き。
    expect(gate.accepts(px(-2, 48))).toBe(false);
    expect(gate.accepts(px(-6, 64))).toBe(true);
  });
  it("画面が固まってまとまって届いた入力では、間が空いていても大きくても開かない", () => {
    const gate = createWheelGate();
    gate.accepts(px(20, 0));
    gate.accepts(px(60, 16));
    gate.close();
    const first = feed(gate, inertia(55, 20, 0.95), 16);
    expect(first.opened).toEqual([]);
    expect(first.end).toBeGreaterThan(250);
    // 描き直しで 200ms 固まり、その間の入力がまとまって届く。
    const time = first.end + 200;
    expect(gate.accepts(px(180, time), true)).toBe(false);
    // そのあとの慣性の続きも捨てる (まとまった入力とは比べない)。
    expect(feed(gate, inertia(14, 1, 0.95), time).opened).toEqual([]);
  });
  it("閉じ直すと、待つ時間をそこから数え直す", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    expect(gate.accepts(px(40, 200))).toBe(false);
    gate.close();
    // 最初に閉じてからは 250ms を過ぎているが、閉じ直してからは過ぎていない。
    expect(gate.accepts(px(30, 300))).toBe(false);
    expect(gate.isClosed()).toBe(true);
  });
  it("目盛りのあるホイールは、いつでも受け付ける", () => {
    const gate = createWheelGate();
    gate.accepts({ delta: 120, time: 0, notch: true });
    gate.close();
    expect(gate.accepts({ delta: 120, time: 16, notch: true })).toBe(true);
  });
});

describe("createWheelStepper", () => {
  it("十分にたまったら 1 つ移り、向きは動かした向き", () => {
    const stepper = createWheelStepper(60);
    expect(stepper.push(px(20, 0))).toBeNull();
    expect(stepper.push(px(20, 16))).toBeNull();
    expect(stepper.push(px(25, 32))).toBe(1);
    const back = createWheelStepper(60);
    expect(back.push(px(-100, 0))).toBe(-1);
  });
  it("移ったあとの慣性では、もう一度移らない", () => {
    const stepper = createWheelStepper(60);
    expect(stepper.push(px(90, 0))).toBe(1);
    let moved = 0;
    for (let index = 1; index <= 40; index += 1) {
      if (stepper.push(px(90 - index * 2, index * 16))) moved += 1;
    }
    expect(moved).toBe(0);
  });
  it("間を空けて回したマウスのホイールは、1 目盛りごとに移る", () => {
    const stepper = createWheelStepper(60);
    expect(stepper.push(px(100, 0))).toBe(1);
    expect(stepper.push(px(100, 150))).toBe(1);
    expect(stepper.push(px(-100, 300))).toBe(-1);
  });
  it("行単位の入力は、1 目盛りで移る", () => {
    const stepper = createWheelStepper(600);
    expect(stepper.push({ delta: 40, time: 0, notch: true })).toBe(1);
    expect(stepper.push({ delta: 40, time: 20, notch: true })).toBe(1);
  });
  it("少し動かして止めた分は、次の動きに持ち越さない", () => {
    const stepper = createWheelStepper(60);
    expect(stepper.push(px(40, 0))).toBeNull();
    expect(stepper.push(px(40, 1000))).toBeNull();
    expect(stepper.push(px(30, 1016))).toBe(1);
  });
});

describe("isFingerUp", () => {
  it("動いた量が 0 で deltaX が -0 の入力を、指を離した印と見る", () => {
    expect(isFingerUp({ deltaX: -0, deltaY: 0 })).toBe(true);
    expect(isFingerUp({ deltaX: 0, deltaY: 0 })).toBe(false);
    expect(isFingerUp({ deltaX: -0, deltaY: 3 })).toBe(false);
  });
});

describe("createWheelMotion", () => {
  it("強まっていく間は慣性と見ず、弱まり続けたら慣性と見る", () => {
    const motion = createWheelMotion("x");
    let time = 0;
    let state = { momentum: false, velocity: 0 };
    for (const delta of [2, 6, 15, 30, 55, 90, 120, 100]) {
      time += 16;
      state = motion.push({ delta, time, notch: false });
      expect(state.momentum).toBe(false);
    }
    expect(state.velocity).toBeGreaterThan(0.6);
    let delta = 95;
    for (let i = 0; i < 20 && !state.momentum; i++, delta *= 0.95) {
      time += 16;
      state = motion.push({ delta, time, notch: false });
    }
    expect(state.momentum).toBe(true);
  });

  it("逆向きの動きは、速さが負になる", () => {
    const motion = createWheelMotion("y");
    let state = { momentum: false, velocity: 0 };
    for (let i = 1; i <= 8; i++) {
      state = motion.push({ delta: -40, time: i * 16, notch: false });
    }
    expect(state.velocity).toBeLessThan(-0.6);
    expect(state.momentum).toBe(false);
  });
});

describe("createWheelGate の close(hold)", () => {
  it("待ち時間を短くすると、その後は間の空いた入力を受け付ける", () => {
    const gate = createWheelGate();
    gate.accepts({ delta: 10, time: 0, notch: false });
    gate.close(WHEEL_RELEASE_HOLD_MS);
    expect(gate.accepts({ delta: 8, time: 16, notch: false })).toBe(false);
    expect(
      gate.accepts({
        delta: 5,
        time: WHEEL_RELEASE_HOLD_MS + 60,
        notch: false,
      }),
    ).toBe(true);
  });
});
