import { describe, expect, it } from "vitest";
import {
  createWheelGate,
  createWheelStepper,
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

describe("createWheelGate", () => {
  it("閉じるまでは、どの入力も受け付ける", () => {
    const gate = createWheelGate();
    expect(gate.accepts(px(30, 0))).toBe(true);
    expect(gate.accepts(px(20, 16))).toBe(true);
  });
  it("閉じたあとは、小さくなっていく慣性の続きを捨てる", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    expect(gate.accepts(px(70, 16))).toBe(false);
    expect(gate.accepts(px(50, 32))).toBe(false);
    // 揺らぎの範囲で少し大きくなっても、慣性の続きとして扱う。
    expect(gate.accepts(px(52, 48))).toBe(false);
    expect(gate.accepts(px(10, 64))).toBe(false);
  });
  it("間が空いたら、新しい動きとして受け付ける", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    expect(gate.accepts(px(40, 16))).toBe(false);
    expect(gate.accepts(px(5, 600))).toBe(true);
    // 開いたあとは、続きも受け付ける。
    expect(gate.accepts(px(4, 616))).toBe(true);
  });
  it("閉じた直後は、間が空いただけの小さな入力を受け付けない (描き直しで処理が遅れた慣性)", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    expect(gate.accepts(px(33, 160))).toBe(false);
    expect(gate.accepts(px(30, 176))).toBe(false);
    // マウスのホイールの 1 目盛りは、直後でも受け付ける。
    const mouse = createWheelGate();
    mouse.accepts(px(100, 0));
    mouse.close();
    expect(mouse.accepts(px(100, 160))).toBe(true);
  });
  it("慣性が小さくなったあとで大きく動いたら、新しい動きとして受け付ける", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    // 慣性 (だんだん小さくなる)。
    let time = 0;
    for (let delta = 70; delta > 6; delta *= 0.9) {
      time += 16;
      expect(gate.accepts(px(delta, time))).toBe(false);
    }
    // 慣性が続いているうちに、もう一度払う。
    expect(gate.accepts(px(12, time + 16))).toBe(false);
    expect(gate.accepts(px(45, time + 32))).toBe(true);
  });
  it("指を動かしている途中で閉じても、その動きの続き (速くなっていく) では開かない", () => {
    const gate = createWheelGate();
    let time = 0;
    for (const delta of [2, 6, 15, 30, 55]) {
      time += 16;
      gate.accepts(px(delta, time));
    }
    gate.close();
    // まだ速くなっていく指の動き、そのあとの慣性 (揺れと、2 回分がまとまった入力を含む)。
    const rest = [90, 120, 140, 130];
    for (let delta = 120; delta > 1; delta *= 0.94) rest.push(delta);
    let opened = 0;
    rest.forEach((delta, index) => {
      time += 16;
      const jitter = index % 7 === 3 ? 2 : index % 5 === 0 ? 0.8 : 1;
      if (gate.accepts(px(delta * jitter, time))) opened += 1;
    });
    expect(opened).toBe(0);
  });
  it("描き直しで間が空き、何回分かがまとまって届いた慣性では開かない", () => {
    const gate = createWheelGate();
    gate.accepts(px(20, 0));
    gate.accepts(px(60, 16));
    gate.close();
    expect(gate.accepts(px(240, 140))).toBe(false);
    expect(gate.accepts(px(70, 156))).toBe(false);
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
    let time = 16;
    for (let delta = 55; delta > 20; delta *= 0.95) {
      time += 16;
      expect(gate.accepts(px(delta, time))).toBe(false);
    }
    // 待つ時間を過ぎたあと、描き直しで 200ms 固まり、その間の入力がまとまって届く。
    expect(time).toBeGreaterThan(300);
    time += 200;
    expect(gate.accepts(px(180, time), true)).toBe(false);
    // そのあとの慣性の続きも捨てる (まとまった入力とは比べない)。
    expect(gate.accepts(px(14, time + 16))).toBe(false);
    expect(gate.accepts(px(13, time + 32))).toBe(false);
    // 固まっていないときに間が空いたら、新しい動き。
    expect(gate.accepts(px(3, time + 600))).toBe(true);
  });
  it("閉じ直すと、待つ時間をそこから数え直す", () => {
    const gate = createWheelGate();
    gate.accepts(px(80, 0));
    gate.close();
    expect(gate.accepts(px(40, 400))).toBe(false);
    gate.close();
    // 最初に閉じてからは 450ms を過ぎているが、閉じ直してからは過ぎていない。
    expect(gate.accepts(px(30, 500))).toBe(false);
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
