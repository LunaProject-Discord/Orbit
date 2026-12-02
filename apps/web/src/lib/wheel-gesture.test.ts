import { describe, expect, it } from "vitest";
import { WheelStream } from "@/lib/wheel-gesture";

/** 動きを 16 ms ごとに加える。 */
function feed(stream: WheelStream, deltas: number[], start: { at: number }) {
  for (const delta of deltas) {
    stream.add(start.at, delta);
    start.at += 16;
  }
}

/** 新しく払い始めた指の動き (止まった状態から速くなる)。 */
const STROKE = [2, 6, 14, 24, 30, 30, 26];

describe("WheelStream", () => {
  it("操作を行う位置まで来たあと、速さが落ちたら指を離したとみなす", () => {
    const stream = new WheelStream();
    const clock = { at: 0 };
    feed(stream, STROKE.slice(0, 2), clock);
    stream.begin();
    feed(stream, STROKE.slice(2), clock);
    expect(stream.slowedDown()).toBe(false);
    feed(stream, [20, 16, 12], clock);
    expect(stream.slowedDown()).toBe(true);
  });
});
