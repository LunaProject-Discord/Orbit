// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const apiFetch = vi.fn();
vi.mock("@/lib/api", () => ({
  ApiError: class ApiError extends Error {
    status = 0;
  },
  apiFetch: (...args: unknown[]) => apiFetch(...args),
  getToken: () => "token",
}));

import { type ServerEvent, STALE_MS, subscribeEvents } from "@/lib/events";

type Connection = {
  send: (text: string) => void;
  close: () => void;
  signal: AbortSignal;
};

/** apiFetch の 1 回分の応答 (SSE の接続) を作る。 */
function connection(signal: AbortSignal): {
  response: Response;
  handle: Connection;
} {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(c) {
      controller = c;
    },
  });
  signal.addEventListener("abort", () => {
    try {
      controller.error(new DOMException("aborted", "AbortError"));
    } catch {
      // すでに閉じている。
    }
  });
  const encoder = new TextEncoder();
  return {
    response: { body } as Response,
    handle: {
      send: (text) => controller.enqueue(encoder.encode(text)),
      close: () => controller.close(),
      signal,
    },
  };
}

describe("subscribeEvents", () => {
  let connections: Connection[];
  let events: ServerEvent[];
  let states: boolean[];
  let stop: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    connections = [];
    events = [];
    states = [];
    apiFetch.mockReset();
    apiFetch.mockImplementation(
      async (_path: string, options: { signal: AbortSignal }) => {
        const { response, handle } = connection(options.signal);
        connections.push(handle);
        return response;
      },
    );
    stop = subscribeEvents((event) => events.push(event), {
      onState: (connected) => states.push(connected),
    });
  });

  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("届いたイベントを渡し、ping は渡さない", async () => {
    await vi.advanceTimersByTimeAsync(0);
    connections[0]?.send('event: ready\ndata: {"seq":"1"}\n\n');
    connections[0]?.send("event: ping\ndata: \n\n");
    connections[0]?.send('event: change\ndata: {"seq":"2"}\n\n');
    await vi.advanceTimersByTimeAsync(0);
    expect(events.map((event) => event.event)).toEqual(["ready", "change"]);
    expect(states).toEqual([true]);
  });

  it("何も届かなくなった接続は、切れたものとして待たずに繋ぎ直す", async () => {
    await vi.advanceTimersByTimeAsync(0);
    expect(connections).toHaveLength(1);
    // ping が届いている間は繋いだままにする。
    for (let i = 0; i < 4; i++) {
      await vi.advanceTimersByTimeAsync(25_000);
      connections[0]?.send("event: ping\ndata: \n\n");
    }
    expect(connections).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(STALE_MS + 10_000);
    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(2);
    // 繋ぎ直しの間は、切れたことにしない。
    expect(states).toEqual([true, true]);
  });

  it("切れて待っている間に画面へ戻ってきたら、すぐ繋ぎ直す", async () => {
    await vi.advanceTimersByTimeAsync(0);
    // 続けて失敗させて、待ち時間を延ばす。
    apiFetch.mockRejectedValue(new Error("offline"));
    connections[0]?.close();
    await vi.advanceTimersByTimeAsync(20_000);
    const failed = apiFetch.mock.calls.length;
    apiFetch.mockImplementation(
      async (_path: string, options: { signal: AbortSignal }) => {
        const { response, handle } = connection(options.signal);
        connections.push(handle);
        return response;
      },
    );
    // 次の試行は何秒も先。画面へ戻ってきたら待たない。
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(0);
    expect(apiFetch.mock.calls.length).toBe(failed + 1);
    expect(connections).toHaveLength(2);
    expect(states.at(-1)).toBe(true);
  });

  it("画面へ戻ってきたとき、しばらく何も届いていない接続は繋ぎ直す", async () => {
    await vi.advanceTimersByTimeAsync(0);
    // 端末が止まっていた間 (スリープなど) はタイマーも動かないので、時刻だけを進める。
    vi.setSystemTime(Date.now() + 45_000);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connections[0]?.signal.aborted).toBe(true);
    expect(connections).toHaveLength(2);
  });

  it("届いている接続は、画面へ戻ってきても繋ぎ直さない", async () => {
    await vi.advanceTimersByTimeAsync(0);
    await vi.advanceTimersByTimeAsync(20_000);
    window.dispatchEvent(new Event("focus"));
    await vi.advanceTimersByTimeAsync(0);
    expect(connections).toHaveLength(1);
  });
});
