import { describe, expect, it } from "vitest";
import {
  DEFAULT_DESKTOP_QUIET_MINUTES,
  isMobileQuiet,
  isMobileUserAgent,
  readDesktopQuietMinutes,
} from "./desktop-presence.js";

describe("readDesktopQuietMinutes", () => {
  it("選べる値はそのまま、ほかは標準の値", () => {
    expect(readDesktopQuietMinutes(0)).toBe(0);
    expect(readDesktopQuietMinutes(10)).toBe(10);
    expect(readDesktopQuietMinutes(null)).toBe(DEFAULT_DESKTOP_QUIET_MINUTES);
    expect(readDesktopQuietMinutes(7)).toBe(DEFAULT_DESKTOP_QUIET_MINUTES);
    expect(readDesktopQuietMinutes("5")).toBe(DEFAULT_DESKTOP_QUIET_MINUTES);
  });
});

describe("isMobileQuiet", () => {
  const now = Date.UTC(2026, 11, 6, 12, 0, 0);
  it("最後の操作から止める時間がたっていなければ止める", () => {
    expect(
      isMobileQuiet({ activeAt: new Date(now - 4 * 60_000), minutes: 5, now }),
    ).toBe(true);
  });
  it("止める時間がたったら送る", () => {
    expect(
      isMobileQuiet({ activeAt: new Date(now - 5 * 60_000), minutes: 5, now }),
    ).toBe(false);
  });
  it("オフ (0 分) や、知らせが無いときは送る", () => {
    expect(isMobileQuiet({ activeAt: new Date(now), minutes: 0, now })).toBe(
      false,
    );
    expect(isMobileQuiet({ activeAt: null, minutes: 5, now })).toBe(false);
  });
  it("時計のずれで少し先の時刻でも止める", () => {
    expect(isMobileQuiet({ activeAt: now + 10_000, minutes: 1, now })).toBe(
      true,
    );
  });
});

describe("isMobileUserAgent", () => {
  it("スマホのブラウザーを見分ける", () => {
    expect(
      isMobileUserAgent(
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36",
      ),
    ).toBe(true);
    expect(
      isMobileUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1",
      ),
    ).toBe(true);
  });
  it("パソコンのブラウザーと不明はスマホではない", () => {
    expect(
      isMobileUserAgent(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36",
      ),
    ).toBe(false);
    expect(isMobileUserAgent(null)).toBe(false);
  });
});
