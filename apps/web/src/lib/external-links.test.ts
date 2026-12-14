// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import {
  externalLinkOf,
  externalUrl,
  interceptExternalLinks,
  linkAccountOf,
  openExternally,
} from "./external-links";
import { resetLinkProfilesForTest } from "./link-profiles";

const APP = "https://localhost";

describe("externalUrl", () => {
  it("ほかのサイトとメールアドレスは外で開く", () => {
    expect(externalUrl("https://example.com/a?b=1#c", APP)).toBe(
      "https://example.com/a?b=1#c",
    );
    expect(externalUrl("http://example.com/", APP)).toBe("http://example.com/");
    expect(externalUrl("mailto:someone@example.com", APP)).toBe(
      "mailto:someone@example.com",
    );
  });

  it("このアプリの画面と、ほかの種類の URL は対象にしない", () => {
    expect(externalUrl("https://localhost/settings", APP)).toBeNull();
    expect(externalUrl("about:srcdoc#top", APP)).toBeNull();
    expect(externalUrl("javascript:alert(1)", APP)).toBeNull();
    expect(externalUrl("file:///etc/passwd", APP)).toBeNull();
    expect(externalUrl("壊れた URL", APP)).toBeNull();
  });
});

describe("interceptExternalLinks", () => {
  const setup = (html: string) => {
    document.body.innerHTML = html;
    const open = vi.fn();
    const stop = interceptExternalLinks(document, open, APP);
    return { open, stop };
  };

  it("リンクの中の要素を押しても、外部の URL を開く", () => {
    const { open, stop } = setup(
      '<a href="https://example.com/x"><b id="inner">開く</b></a>',
    );
    const event = new MouseEvent("click", { bubbles: true, cancelable: true });
    document.getElementById("inner")?.dispatchEvent(event);
    expect(open).toHaveBeenCalledWith("https://example.com/x", null);
    expect(event.defaultPrevented).toBe(true);
    stop();
  });

  it("アプリの中のリンクと、リンクでない場所はそのままにする", () => {
    const { open, stop } = setup(
      '<a id="app" href="https://localhost/settings">設定</a><p id="text">本文</p>',
    );
    for (const id of ["app", "text"]) {
      const event = new MouseEvent("click", {
        bubbles: true,
        cancelable: true,
      });
      document.getElementById(id)?.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
    }
    expect(open).not.toHaveBeenCalled();
    stop();
  });

  it("解除した後は受け取らない", () => {
    const { open, stop } = setup('<a id="a" href="https://example.com/">x</a>');
    stop();
    document
      .getElementById("a")
      ?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    expect(open).not.toHaveBeenCalled();
  });
});

describe("externalLinkOf", () => {
  it("要素でないものは無視する", () => {
    expect(externalLinkOf(null, APP)).toBeNull();
    expect(externalLinkOf(window, APP)).toBeNull();
  });
});

describe("linkAccountOf", () => {
  it("リンクを含む範囲のアカウントを返す (本文の枠の中なら枠の外をたどる)", () => {
    document.body.innerHTML =
      '<article data-link-account="acc-1"><a id="top" href="https://example.com/">a</a><div id="frame"></div></article><a id="none" href="https://example.com/">b</a>';
    expect(linkAccountOf(document.getElementById("top"))).toBe("acc-1");
    expect(linkAccountOf(document.getElementById("none"))).toBeNull();
    // 本文の枠の中の文書と要素 (happy-dom は iframe を読み込めないので、形だけ作る)。
    const frame = document.getElementById("frame");
    const innerDoc = { defaultView: { frameElement: frame } };
    const innerLink = {
      closest: () => null,
      ownerDocument: innerDoc,
    };
    expect(linkAccountOf(innerLink)).toBe("acc-1");
    expect(linkAccountOf(innerDoc)).toBe("acc-1");
    document.body.innerHTML = "";
  });
});

describe("openExternally", () => {
  const asDesktop = () => {
    (
      window as unknown as { __TAURI_INTERNALS__?: unknown }
    ).__TAURI_INTERNALS__ = {};
    return () => {
      delete (window as unknown as { __TAURI_INTERNALS__?: unknown })
        .__TAURI_INTERNALS__;
    };
  };

  it("デスクトップ版では画面を移動させず、アプリ側に直接渡す (http でも警告を出さない)", async () => {
    const restore = asDesktop();
    const invoke = vi.fn().mockResolvedValue(true);
    const navigate = vi.fn();
    openExternally("http://example.com/a", null, invoke, navigate);
    await vi.waitFor(() => expect(invoke).toHaveBeenCalled());
    await Promise.resolve();
    expect(invoke).toHaveBeenCalledWith("open_external_url", {
      url: "http://example.com/a",
    });
    expect(navigate).not.toHaveBeenCalled();
    restore();
  });

  it("アカウントの指定があれば、選んだプロファイルをアプリ側へ渡す", async () => {
    const restore = asDesktop();
    window.localStorage.setItem(
      "orbit.link-profiles.v1",
      JSON.stringify({
        "acc-1": { mode: "profile", browser: "edge", profile: "Profile 1" },
      }),
    );
    resetLinkProfilesForTest();
    const invoke = vi.fn().mockResolvedValue(true);
    openExternally("https://example.com/", "acc-1", invoke, vi.fn());
    await vi.waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("open_external_url", {
        url: "https://example.com/",
        target: { browser: "edge", profile: "Profile 1" },
      }),
    );
    window.localStorage.clear();
    resetLinkProfilesForTest();
    restore();
  });

  it("アカウントで選んでいなければ・アカウントが無ければ、アプリ全体の設定で開く", async () => {
    const restore = asDesktop();
    window.localStorage.setItem(
      "orbit.link-profiles.v1",
      JSON.stringify({
        "*": { mode: "profile", browser: "chrome", profile: "Default" },
      }),
    );
    resetLinkProfilesForTest();
    const invoke = vi.fn().mockResolvedValue(true);
    openExternally("https://example.com/", "acc-1", invoke, vi.fn());
    openExternally("https://example.com/b", null, invoke, vi.fn());
    await vi.waitFor(() => expect(invoke).toHaveBeenCalledTimes(2));
    expect(invoke).toHaveBeenCalledWith("open_external_url", {
      url: "https://example.com/",
      target: { browser: "chrome", profile: "Default" },
    });
    expect(invoke).toHaveBeenCalledWith("open_external_url", {
      url: "https://example.com/b",
      target: { browser: "chrome", profile: "Default" },
    });
    window.localStorage.clear();
    resetLinkProfilesForTest();
    restore();
  });

  it("コマンドが無い古いデスクトップ版では、画面を移動させて開く", async () => {
    const restore = asDesktop();
    const invoke = vi.fn().mockResolvedValue(null);
    const navigate = vi.fn();
    openExternally("https://example.com/", null, invoke, navigate);
    await vi.waitFor(() =>
      expect(navigate).toHaveBeenCalledWith("https://example.com/"),
    );
    restore();
  });

  it("スマホアプリなどでは、画面を移動させて開く", () => {
    const invoke = vi.fn();
    const navigate = vi.fn();
    openExternally("http://example.com/", null, invoke, navigate);
    expect(invoke).not.toHaveBeenCalled();
    expect(navigate).toHaveBeenCalledWith("http://example.com/");
  });
});
