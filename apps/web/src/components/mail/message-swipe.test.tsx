// @vitest-environment happy-dom
import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageSwipe } from "@/components/mail/message-swipe";
import recording from "@/lib/calendar/wheel-recording.fixture.json";

const WIDTH = 400;

/** 開いているメールの画面と同じく、左へ払うと次のメール、右へ払うと前のメールへ移る。 */
function Viewer({
  count,
  onShow,
  wheel = false,
  peeks = false,
}: {
  count: number;
  onShow: (index: number) => void;
  wheel?: boolean;
  /** 隣のメールを横に並べて出す。 */
  peeks?: boolean;
}) {
  const [index, setIndex] = useState(0);
  onShow(index);
  const peekAt = (at: number) =>
    at >= 0 && at < count
      ? { key: `message-${at}`, node: <p>message {at}</p> }
      : null;
  return (
    <MessageSwipe
      wheel={wheel}
      resetKey={`message-${index}`}
      peeks={
        peeks
          ? { left: peekAt(index + 1), right: peekAt(index - 1) }
          : undefined
      }
      left={
        index < count - 1
          ? {
              label: "次のメール",
              icon: ChevronRightIcon,
              color: "",
              exits: true,
              run: () => setIndex((current) => current + 1),
            }
          : null
      }
      right={
        index > 0
          ? {
              label: "前のメール",
              icon: ChevronLeftIcon,
              color: "",
              exits: true,
              run: () => setIndex((current) => current - 1),
            }
          : null
      }
    >
      {/* メールが替わると中身も作り直される (読み込み中の表示に替わるなど)。 */}
      <p key={index}>message {index}</p>
    </MessageSwipe>
  );
}

let container: HTMLDivElement;
let root: Root;
let now = 0;

function surface(): Element {
  const element = container.querySelector("[data-message-swipe]");
  if (!element) throw new Error("no swipe surface");
  return element;
}

/** 指 1 本の touch イベントを送る。 */
function touch(
  type: "touchstart" | "touchmove" | "touchend",
  id: number,
  x: number,
  target: () => Element = surface,
) {
  now += 16;
  const point = {
    identifier: id,
    screenX: x,
    screenY: 300,
    clientX: x,
    clientY: 300,
  };
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    touches: { value: type === "touchend" ? [] : [point] },
    changedTouches: { value: [point] },
    timeStamp: { value: now },
  });
  act(() => {
    target().dispatchEvent(event);
  });
}

/** 左へ払って離す。 */
function swipeLeft(id: number) {
  let x = 320;
  // 動きは、押し始めた要素へ届き続ける (ブラウザーの touch イベントと同じ)。
  const pressed =
    container.querySelector("[data-message-swipe] p") ?? surface();
  const at = () => pressed;
  touch("touchstart", id, x, at);
  for (let step = 0; step < 10; step++) {
    x -= 20;
    touch("touchmove", id, x, at);
  }
  now += 200;
  touch("touchend", id, x, at);
}

/** 動きが作られた時刻 (event.timeStamp)。届いて処理される時刻 (タイマー) とは別に進める。 */
let eventClock = 1000;

function wheelEvent(deltaX: number, timeStamp: number): Event {
  const event = new Event("wheel", { bubbles: true, cancelable: true });
  Object.defineProperties(event, {
    deltaX: { value: deltaX },
    deltaY: { value: 0 },
    deltaMode: { value: 0 },
    ctrlKey: { value: false },
    timeStamp: { value: timeStamp },
  });
  return event;
}

/** トラックパッドの横の動きを 1 つ送る。次の動きは 1 コマ (16 ms) あとに作られる。 */
function wheel(deltaX: number) {
  const event = wheelEvent(deltaX, eventClock);
  eventClock += 16;
  act(() => {
    surface().dispatchEvent(event);
  });
  act(() => vi.advanceTimersByTime(16));
}

/**
 * タッチパッドから指を離した印 (Windows の Chromium は、動いた量が 0 で deltaX が -0 の入力を送る)。
 * 時刻は直前の入力と同じコマ。
 */
function fingerUp() {
  const event = wheelEvent(-0, eventClock - 8);
  act(() => {
    surface().dispatchEvent(event);
  });
}

/** 指を離して、次に払い始めるまで待つ。 */
function pause(ms: number) {
  eventClock += ms;
  act(() => vi.advanceTimersByTime(ms));
}

/** 慣性の動き。弱まりながら続く。 */
function inertia(frames: number, from = 22): number[] {
  const deltas: number[] = [];
  let delta = from;
  for (let frame = 0; frame < frames; frame++) {
    deltas.push(Math.max(1, Math.round(delta)));
    delta *= 0.9;
  }
  return deltas;
}

/** 2 本指で左へ払う。指を離したあとも、弱まりながら慣性の動きが続く。 */
function trackpadSwipeLeft(frames: number) {
  for (const delta of [2, 6, 14, 24, 30, 30, 26]) wheel(delta);
  fingerUp();
  for (const delta of inertia(frames)) wheel(delta);
}

/**
 * 2 本指で左へ払う。払い終わりに指をほぼ止めて (そこで操作が決まる)、そのあとも
 * 慣性の動きが続く。別のメールへ移ると、描き直している間 (300 ms) 画面が固まり、
 * その間に作られた動きは、固まりが解けたあとに 1 つに合わさって届く (ブラウザーの動作)。
 */
function trackpadSwipeLeftWithFreeze(moved: () => boolean) {
  for (const delta of [2, 6, 14, 24, 30, 30, 26, 2]) wheel(delta);
  const tail = inertia(50, 20);
  let frozen = false;
  for (let index = 0; index < tail.length; index++) {
    if (!frozen && moved()) {
      frozen = true;
      const held = tail.slice(index, index + 18);
      act(() => vi.advanceTimersByTime(300));
      // 作られた時刻は、固まる前の動きから途切れずに続いている。
      const merged = wheelEvent(
        held.reduce((sum, delta) => sum + delta, 0),
        eventClock + 16 * (held.length - 1),
      );
      eventClock += 16 * held.length;
      act(() => {
        surface().dispatchEvent(merged);
      });
      index += held.length - 1;
      continue;
    }
    wheel(tail[index] ?? 1);
  }
}

/** 実機 (Windows の Edge) のタッチパッドの横の動きの記録 (calendar/wheel-recording.fixture.json)。 */
const swipeRecords = recording.records.filter(
  (record) =>
    record.axis === "x" && record.events.some((event) => event[3] === 1),
);
type RecordedEvent = (typeof swipeRecords)[number]["events"][number];

/**
 * 記録した入力を、記録の時刻どおりに送る (左右を逆にするときは flip を -1 に)。指を離した印は
 * deltaX が -0 の入力。記録の始まりは、いまの時刻の 1 秒後にする。
 */
function replay(events: RecordedEvent[], flip = 1) {
  const start = eventClock + 1000;
  let previous = start - 1000;
  for (const [time, deltaX, , up] of events) {
    const at = start + time;
    act(() => vi.advanceTimersByTime(at - previous));
    previous = at;
    const event = wheelEvent(up ? -0 : deltaX * flip, at);
    act(() => {
      surface().dispatchEvent(event);
    });
  }
  eventClock = previous + 16;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(WIDTH);
  vi.stubGlobal("innerWidth", WIDTH);
  vi.stubGlobal("screenX", 0);
  // 動きを抑える設定にして、入ってくる動き (Web Animations) を使わない。
  document.documentElement.dataset.motion = "off";
  (
    globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  delete document.documentElement.dataset.motion;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 横に並べている隣のメールの表示。 */
function pane(position: string): Element | null {
  return container.querySelector(`[data-swipe-peek="${position}"]`);
}

describe("MessageSwipe", () => {
  it("隣のメールを横に並べて、指に合わせて動かす", () => {
    act(() => root.render(<Viewer count={5} peeks onShow={() => {}} />));
    // 開いた直後は用意しない。
    expect(pane("next")).toBeNull();
    act(() => vi.advanceTimersByTime(400));
    expect(pane("next")?.textContent).toBe("message 1");
    // 最初のメールには前が無い。
    expect(pane("previous")).toBeNull();
    // 後ろの文言 (次のメール) は出さない。
    touch("touchstart", 1, 320);
    touch("touchmove", 1, 300);
    touch("touchmove", 1, 250);
    expect(container.textContent).not.toContain("次のメール");
    const content = pane("next")?.parentElement as HTMLElement;
    expect(content.style.transform).toBe("translateX(-70px)");
  });

  it("払うと、並べていた隣のメールの表示をそのまま使って移る", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} peeks onShow={(index) => (shown = index)} />,
      ),
    );
    act(() => vi.advanceTimersByTime(400));
    const next = pane("next");
    swipeLeft(1);
    act(() => vi.advanceTimersByTime(200));
    expect(shown).toBe(1);
    // 同じ要素を作り直さずに、今の位置へ重ねる (本文の枠を読み込み直さない)。
    expect(pane("landing")).toBe(next);
    const content = next?.parentElement as HTMLElement;
    expect(content.style.transform).toBe("");
    // 移った先の表示ができあがったら外す。
    act(() => vi.advanceTimersByTime(100));
    expect(pane("landing")).toBeNull();
    // 少し経つと、新しい前後のメールを並べる。
    act(() => vi.advanceTimersByTime(400));
    expect(pane("next")?.textContent).toBe("message 2");
    expect(pane("previous")?.textContent).toBe("message 0");
  });

  it("隣のメールを並べていても、続けて払えば続けて移る", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} peeks onShow={(index) => (shown = index)} />,
      ),
    );
    swipeLeft(1);
    act(() => vi.advanceTimersByTime(50));
    swipeLeft(2);
    act(() => vi.advanceTimersByTime(50));
    swipeLeft(3);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(3);
    expect(pane("landing")).toBeNull();
  });

  it("左へ払うと、画面の外へ送り出してから次のメールへ移る", () => {
    let shown = -1;
    act(() =>
      root.render(<Viewer count={5} onShow={(index) => (shown = index)} />),
    );
    swipeLeft(1);
    expect(shown).toBe(0);
    act(() => vi.advanceTimersByTime(200));
    expect(shown).toBe(1);
  });

  it("送り出している間に続けて払っても受け付ける", () => {
    let shown = -1;
    act(() =>
      root.render(<Viewer count={5} onShow={(index) => (shown = index)} />),
    );
    swipeLeft(1);
    act(() => vi.advanceTimersByTime(50));
    swipeLeft(2);
    act(() => vi.advanceTimersByTime(50));
    swipeLeft(3);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(3);
  });

  it("移ったあと、すぐに払っても受け付ける", () => {
    let shown = -1;
    act(() =>
      root.render(<Viewer count={5} onShow={(index) => (shown = index)} />),
    );
    swipeLeft(1);
    act(() => vi.advanceTimersByTime(200));
    expect(shown).toBe(1);
    swipeLeft(2);
    act(() => vi.advanceTimersByTime(200));
    expect(shown).toBe(2);
  });

  it("トラックパッドで払ったあとの慣性では、続けて移らない", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    trackpadSwipeLeft(80);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(1);
  });

  it("トラックパッドで、慣性の途中や直後に続けて払っても受け付ける", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    // 慣性の途中で次を払う (指を置くと慣性は止まり、少し間が空いてから次の動きが届く)。
    trackpadSwipeLeft(8);
    pause(120);
    trackpadSwipeLeft(8);
    // 慣性が終わった直後に次を払う。
    pause(120);
    trackpadSwipeLeft(40);
    pause(120);
    trackpadSwipeLeft(40);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(4);
  });

  it("同じ向きに 2 回払うと、画面が固まっても 2 回だけ移る", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    const first = shown;
    trackpadSwipeLeftWithFreeze(() => shown !== first);
    pause(200);
    const second = shown;
    trackpadSwipeLeftWithFreeze(() => shown !== second);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(2);
  });

  it("トラックパッドで払うと、慣性が終わるのを待たずに移る", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    for (const delta of [2, 6, 14, 24, 30, 30, 26]) wheel(delta);
    // まだ慣性が強く続いている (1 コマ 4 px 以上) うちに移る。
    for (const delta of inertia(16)) wheel(delta);
    expect(shown).toBe(1);
  });

  it("トラックパッドで、慣性が続いている上から間を空けずに払い直しても受け付ける", () => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={5} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    trackpadSwipeLeft(14);
    // 慣性 (まだ 1 コマ 5 px ほど) に重なって、次の指の動きが届く。
    const tail = inertia(30, 5);
    const stroke = [2, 6, 14, 24, 30, 30, 26];
    stroke.forEach((delta, index) => {
      wheel(delta + (tail[index] ?? 0));
    });
    fingerUp();
    for (const delta of inertia(40)) wheel(delta);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(2);
  });

  it.each(
    swipeRecords.map((record) => [record.task, record] as const),
  )("実機の記録 (%s) で、払った回数だけ移る", (_task, record) => {
    let shown = -1;
    act(() =>
      root.render(
        <Viewer count={8} wheel onShow={(index) => (shown = index)} />,
      ),
    );
    replay(record.events);
    act(() => vi.advanceTimersByTime(1000));
    expect(shown).toBe(record.shifts);
  });

  it("実機の記録で、払ったあとの慣性の途中で続けて払っても、2 回移る", () => {
    // 1 回目の指を離してから after ms で慣性を打ち切り (指を置くと慣性は止まる)、33ms あとに
    // 2 回目を払う。2 回目は払う動きだけ (強い慣性の途中で、ゆっくり動かして止めてから離す
    // 動きは、慣性と見分けられないことがある)。
    const singles = swipeRecords.filter((record) => record.shifts === 1);
    const flicks = singles.filter((record) => record.task.includes("払う"));
    const misses: string[] = [];
    for (const first of singles) {
      const lifted = Math.max(
        ...first.events
          .filter((event) => event[3] === 1)
          .map((event) => event[0]),
      );
      for (const second of flicks) {
        for (const after of [150, 300, 600, 900]) {
          let shown = -1;
          act(() =>
            root.render(
              <Viewer
                key={`${first.task}-${second.task}-${after}`}
                count={8}
                wheel
                onShow={(index) => (shown = index)}
              />,
            ),
          );
          const cut = lifted + after;
          const events = first.events.filter((event) => event[0] < cut);
          for (const event of second.events) {
            events.push([cut + 33 + event[0], event[1], event[2], event[3]]);
          }
          replay(events);
          act(() => vi.advanceTimersByTime(1000));
          if (shown !== 2) {
            misses.push(
              `${first.task} → ${second.task} (${after}ms): ${shown}`,
            );
          }
        }
      }
    }
    expect(misses).toEqual([]);
  });
});
