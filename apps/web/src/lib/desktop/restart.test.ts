// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { currentAppPath, onBeforeRestart, runRestartTasks } from "./restart";

afterEach(() => {
  vi.useRealTimers();
});

describe("runRestartTasks", () => {
  it("登録した準備をすべて行い、解除したものは行わない", async () => {
    const done: string[] = [];
    const stopA = onBeforeRestart(async () => {
      await Promise.resolve();
      done.push("a");
    });
    const stopB = onBeforeRestart(() => {
      done.push("b");
    });
    const stopC = onBeforeRestart(() => {
      done.push("c");
    });
    stopC();
    await runRestartTasks();
    expect(done.sort()).toEqual(["a", "b"]);
    stopA();
    stopB();
  });

  it("失敗した準備があっても、ほかの準備は行う", async () => {
    const done: string[] = [];
    const stopA = onBeforeRestart(() => {
      throw new Error("x");
    });
    const stopB = onBeforeRestart(async () => {
      done.push("b");
    });
    await expect(runRestartTasks()).resolves.toBeUndefined();
    expect(done).toEqual(["b"]);
    stopA();
    stopB();
  });

  it("終わらない準備は時間で切り上げる", async () => {
    vi.useFakeTimers();
    const stop = onBeforeRestart(() => new Promise<void>(() => {}));
    let finished = false;
    const running = runRestartTasks(1_000).then(() => {
      finished = true;
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(finished).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    await running;
    expect(finished).toBe(true);
    stop();
  });
});

describe("currentAppPath", () => {
  it("パスと ? 以降を返す", () => {
    expect(
      currentAppPath({
        pathname: "/mail/compose/abc",
        search: "?window=compose",
      }),
    ).toBe("/mail/compose/abc?window=compose");
    expect(currentAppPath({ pathname: "/calendar", search: "" })).toBe(
      "/calendar",
    );
  });
});
