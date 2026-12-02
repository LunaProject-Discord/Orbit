// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";

const windowListen = vi.fn(
  async (_event: string, _handler: (event: { payload: unknown }) => void) =>
    () => {},
);
const globalListen = vi.fn(async () => () => {});
vi.mock("@tauri-apps/api/webviewWindow", () => ({
  getCurrentWebviewWindow: () => ({ label: "calendar", listen: windowListen }),
}));
vi.mock("@tauri-apps/api/event", () => ({ listen: globalListen }));

import {
  desktopPlatform,
  desktopWindowLabel,
  invokeDesktop,
  isDesktopApp,
  listenDesktop,
  toDesktopPlatform,
} from "./app";

type TauriWindow = { __TAURI_INTERNALS__?: unknown };

afterEach(() => {
  delete (window as unknown as TauriWindow).__TAURI_INTERNALS__;
  delete document.documentElement.dataset.desktop;
});

describe("isDesktopApp", () => {
  it("ブラウザーでは false", () => {
    expect(isDesktopApp()).toBe(false);
  });

  it("Tauri の中では true", () => {
    (window as unknown as TauriWindow).__TAURI_INTERNALS__ = {};
    expect(isDesktopApp()).toBe(true);
  });
});

describe("desktopPlatform", () => {
  it("html の data-desktop から OS を読む", () => {
    expect(desktopPlatform()).toBeNull();
    document.documentElement.dataset.desktop = "macos";
    expect(desktopPlatform()).toBe("macos");
  });

  it("知らない値は null", () => {
    expect(toDesktopPlatform("windows")).toBe("windows");
    expect(toDesktopPlatform("linux")).toBe("linux");
    expect(toDesktopPlatform("android")).toBeNull();
    expect(toDesktopPlatform(undefined)).toBeNull();
  });
});

describe("ブラウザーでの呼び出し", () => {
  it("コマンドは呼ばずに null を返す", async () => {
    await expect(invokeDesktop("set_unread_count", { count: 1 })).resolves.toBe(
      null,
    );
  });

  it("イベントの登録は何もしない", () => {
    const stop = listenDesktop("desktop://open-message", () => {
      throw new Error("呼ばれないはず");
    });
    expect(() => stop()).not.toThrow();
  });
});

describe("アプリ内でのイベントの登録", () => {
  it("今のウィンドウ宛て (と全ウィンドウ宛て) だけを受け取るよう、ウィンドウの listen を使う", async () => {
    (window as unknown as TauriWindow).__TAURI_INTERNALS__ = {};
    const received: unknown[] = [];
    const stop = listenDesktop("desktop://open-message", (payload) =>
      received.push(payload),
    );
    await vi.waitFor(() => expect(windowListen).toHaveBeenCalled());
    // メインウィンドウ宛ての通知がカレンダーのウィンドウへ届かないよう、宛先を問わない listen は使わない。
    expect(globalListen).not.toHaveBeenCalled();
    const [event, handler] = windowListen.mock.calls[0] ?? [];
    expect(event).toBe("desktop://open-message");
    handler?.({ payload: { messageId: null } });
    expect(received).toEqual([{ messageId: null }]);
    stop();
  });
});

describe("desktopWindowLabel", () => {
  it("ブラウザーでは null", () => {
    expect(desktopWindowLabel()).toBeNull();
  });

  it("アプリの中では、今のウィンドウの名前", () => {
    (window as unknown as TauriWindow).__TAURI_INTERNALS__ = {
      metadata: { currentWebview: { label: "calendar" } },
    };
    expect(desktopWindowLabel()).toBe("calendar");
  });
});
