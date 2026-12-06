import { describe, expect, it } from "vitest";
import {
  PRESENCE_SEND_MS,
  PRESENCE_TICK_MS,
  type PresenceDeps,
  startDesktopPresence,
} from "./presence";

function setup(options: { system: number | null; main?: boolean }) {
  let now = 1_000_000;
  const sent: number[] = [];
  const listeners = new Map<string, () => void>();
  let tick: (() => void) | null = null;
  let system = options.system;
  const deps: Partial<PresenceDeps> = {
    systemIdleSeconds: async () => system,
    isMainWindow: () => options.main ?? true,
    send: async (idle) => {
      sent.push(idle);
    },
    now: () => now,
    target: {
      addEventListener: (name: string, listener: unknown) => {
        listeners.set(name, listener as () => void);
      },
      removeEventListener: (name: string) => {
        listeners.delete(name);
      },
    } as unknown as PresenceDeps["target"],
    setInterval: (callback) => {
      tick = callback;
      return 1;
    },
    clearInterval: () => {
      tick = null;
    },
  };
  const stop = startDesktopPresence(deps);
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    sent,
    stop,
    flush,
    listeners,
    advance: async (ms: number) => {
      now += ms;
      tick?.();
      await flush();
    },
    input: async (name = "pointermove") => {
      listeners.get(name)?.();
      await flush();
    },
    setSystem: (value: number | null) => {
      system = value;
    },
  };
}

describe("startDesktopPresence", () => {
  it("OS の値で操作があれば知らせ、30 秒は間を空ける", async () => {
    const t = setup({ system: 3 });
    await t.flush();
    expect(t.sent).toEqual([3]);
    await t.advance(PRESENCE_TICK_MS);
    expect(t.sent).toHaveLength(1);
    await t.advance(PRESENCE_SEND_MS - PRESENCE_TICK_MS);
    expect(t.sent).toHaveLength(2);
    t.stop();
  });

  it("操作が無ければ知らせない", async () => {
    const t = setup({ system: 600 });
    await t.flush();
    await t.advance(PRESENCE_SEND_MS);
    expect(t.sent).toEqual([]);
    t.stop();
  });

  it("OS の値が読めるときは、メインのウィンドウだけが知らせる", async () => {
    const t = setup({ system: 0, main: false });
    await t.flush();
    await t.advance(PRESENCE_SEND_MS);
    expect(t.sent).toEqual([]);
    t.stop();
  });

  it("OS の値が読めなければ、画面の中の操作から決める", async () => {
    const t = setup({ system: null, main: false });
    await t.flush();
    expect(t.sent).toEqual([]);
    await t.input();
    expect(t.sent).toEqual([0]);
    t.stop();
    expect(t.listeners.size).toBe(0);
  });
});
