import { describe, expect, it } from "vitest";
import recording from "@/lib/calendar/wheel-recording.fixture.json";
import {
  createWheelPan,
  isFingerUp,
  WHEEL_COMMIT_PX,
  type WheelSample,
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

describe("isFingerUp", () => {
  it("動いた量が 0 で deltaX が -0 の入力を、指を離した印と見る", () => {
    expect(isFingerUp({ deltaX: -0, deltaY: 0 })).toBe(true);
    expect(isFingerUp({ deltaX: 0, deltaY: 0 })).toBe(false);
    expect(isFingerUp({ deltaX: -0, deltaY: 3 })).toBe(false);
  });
});

/** 入力が止まったと見る長さ (PeriodSwipe の WHEEL_IDLE_MS と同じ)。 */
const IDLE_MS = 120;

type Step = WheelSample | "up";

/**
 * PeriodSwipe と同じ順で入力を流し、移った向きと、ずらした量の最大を返す。
 * 入力が IDLE_MS 途切れたら idle を呼ぶ。
 */
function play(steps: Step[], distance = 1000) {
  const pan = createWheelPan();
  const shifts: (1 | -1)[] = [];
  let reach = 0;
  let last = Number.NEGATIVE_INFINITY;
  const apply = (result: ReturnType<typeof pan.push>) => {
    if (result.type === "commit") shifts.push(result.direction);
    if (result.type === "move")
      reach = Math.max(reach, Math.abs(result.offset));
  };
  for (const step of steps) {
    if (step === "up") {
      apply(pan.fingerUp());
      continue;
    }
    if (step.time - last > IDLE_MS) apply(pan.idle());
    last = step.time;
    apply(pan.push(step, distance, distance));
  }
  apply(pan.idle());
  return { shifts, reach };
}

/** 1 コマ (16ms) ごとの入力の並び。 */
function stream(deltas: number[], start = 0): WheelSample[] {
  return deltas.map((delta, index) => px(delta, start + index * 16));
}

/** だんだん弱まる慣性の入力。 */
function decay(from: number, rate = 0.95): number[] {
  const deltas: number[] = [];
  for (let delta = from; Math.abs(delta) >= 1; delta *= rate) {
    deltas.push(delta);
  }
  return deltas;
}

describe("createWheelPan: 実機の記録", () => {
  for (const record of recording.records) {
    it(`${record.task}: ${record.shifts} 回だけ移る`, () => {
      const axis = record.axis as "x" | "y";
      const steps: Step[] = [];
      for (const [time, deltaX, deltaY, up] of record.events) {
        if (up) {
          steps.push("up");
          continue;
        }
        const event = {
          deltaX,
          deltaY,
          deltaMode: 0,
          timeStamp: time,
          shiftKey: false,
        };
        if (wheelAxis(event) !== axis) continue;
        const sample = wheelSample(event, axis);
        if (sample) steps.push(sample);
      }
      const { shifts } = play(steps);
      expect(shifts).toHaveLength(record.shifts);
      expect(new Set(shifts).size).toBe(1);
    });
  }
});

describe("createWheelPan", () => {
  it("十分にずれるまでは中身を動かし、ずれたら 1 つ移る", () => {
    const pan = createWheelPan();
    expect(pan.push(px(20, 0), 1000, 1000)).toEqual({
      type: "move",
      offset: -20,
    });
    expect(pan.isTracking()).toBe(true);
    expect(pan.push(px(WHEEL_COMMIT_PX, 16), 1000, 1000)).toEqual({
      type: "commit",
      direction: 1,
    });
    expect(pan.isTracking()).toBe(false);
  });

  it("少しだけ動かして指を離したら戻し、続く慣性では動かさない", () => {
    const { shifts, reach } = play([
      ...stream([4, 6, 8, 6]),
      "up",
      ...stream(decay(6), 96),
    ]);
    expect(shifts).toEqual([]);
    expect(reach).toBe(24);
  });

  it("少しだけでも、勢いよく払って指を離したら移る", () => {
    const { shifts } = play([...stream([8, 14, 20]), "up"]);
    expect(shifts).toEqual([1]);
  });

  it("目盛りのあるマウス (1 目盛り 100px) は、1 目盛りで 1 つずつ移る", () => {
    const { shifts } = play([px(-100, 0), px(-100, 300), px(-100, 600)]);
    expect(shifts).toEqual([-1, -1, -1]);
  });

  it("目盛りの小さいマウス (1 目盛り 33px) は、止まったところで移る", () => {
    const { shifts } = play([px(33, 0), px(33, 500)]);
    expect(shifts).toEqual([1, 1]);
  });

  it("行単位の入力 (目盛り) は、すぐに移る", () => {
    const pan = createWheelPan();
    expect(pan.push({ delta: 40, time: 0, notch: true }, 1000, 1000)).toEqual({
      type: "commit",
      direction: 1,
    });
  });

  it("勢いよく回したホイール (揺れながら弱まる長い流れ) でも、移るのは 1 回", () => {
    // 2 秒あまり続く、速さが 3 割ほど揺れる流れ。
    const deltas = decay(240, 0.98).map(
      (delta, index) => delta * (1 + 0.3 * Math.sin(index * 1.7)),
    );
    const { shifts } = play(stream(deltas));
    expect(shifts).toEqual([1]);
  });

  it("慣性の途中で逆向きに払ったら、逆へ移る", () => {
    const { shifts } = play([
      ...stream([10, 40, 90, 60]),
      "up",
      ...stream(decay(70).slice(0, 20), 80),
      ...stream([-10, -40, -90, -60], 80 + 20 * 16),
      "up",
    ]);
    expect(shifts).toEqual([1, -1]);
  });

  it("慣性が弱まったあとの、ゆっくりした動きも受け付ける", () => {
    const tail = decay(70);
    const { shifts } = play([
      ...stream([10, 40, 90, 60]),
      "up",
      ...stream(tail, 80),
      ...stream([4, 5, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6, 6], 80 + tail.length * 16),
    ]);
    expect(shifts).toEqual([1, 1]);
  });

  it("隣の期間までの距離より先へは、ずらさない", () => {
    const pan = createWheelPan();
    expect(pan.push(px(30, 0), 20, 20)).toEqual({
      type: "commit",
      direction: 1,
    });
  });

  it("observe は入力を控えるだけで、動かさない", () => {
    const pan = createWheelPan();
    pan.push(px(20, 0), 1000, 1000);
    pan.observe(px(20, 16));
    expect(pan.isTracking()).toBe(false);
  });
});
