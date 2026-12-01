import { describe, expect, it } from "vitest";
import { formatPageTitle, windowTitleOf } from "@/lib/page-title";

describe("formatPageTitle", () => {
  it("「画面の名前 - アプリ名」にする。名前が無ければアプリ名だけ", () => {
    expect(formatPageTitle({ brand: "mail", title: "受信トレイ" })).toBe(
      "受信トレイ - Orbit Mail",
    );
    expect(formatPageTitle({ brand: "calendar", title: "2026年12月" })).toBe(
      "2026年12月 - Orbit Calendar",
    );
    expect(formatPageTitle({ brand: "orbit", title: "ログイン" })).toBe(
      "ログイン - Orbit",
    );
    expect(formatPageTitle({ brand: "mail", title: null })).toBe("Orbit Mail");
    expect(formatPageTitle({ brand: null, title: null })).toBe("Orbit");
  });

  it("メールの画面だけ、先頭に未読数を付ける (999 を超えたら 999+)", () => {
    const mail = { brand: "mail" as const, title: "受信トレイ" };
    expect(formatPageTitle({ ...mail, unread: 0 })).toBe(
      "受信トレイ - Orbit Mail",
    );
    expect(formatPageTitle({ ...mail, unread: 3 })).toBe(
      "(3) 受信トレイ - Orbit Mail",
    );
    expect(formatPageTitle({ ...mail, unread: 999 })).toBe(
      "(999) 受信トレイ - Orbit Mail",
    );
    expect(formatPageTitle({ ...mail, unread: 1000 })).toBe(
      "(999+) 受信トレイ - Orbit Mail",
    );
    expect(
      formatPageTitle({ brand: "calendar", title: "2026年12月", unread: 3 }),
    ).toBe("2026年12月 - Orbit Calendar");
    expect(
      formatPageTitle({ brand: "orbit", title: "ログイン", unread: 3 }),
    ).toBe("ログイン - Orbit");
    expect(formatPageTitle({ brand: null, title: null, unread: 3 })).toBe(
      "Orbit",
    );
  });

  it("デスクトップ版のウィンドウの名前には未読数を付けない", () => {
    expect(
      formatPageTitle({
        brand: "mail",
        title: "受信トレイ",
        unread: 3,
        desktop: true,
      }),
    ).toBe("受信トレイ - Orbit Mail");
    expect(windowTitleOf({ brand: "mail", title: "設定", unread: 12 })).toBe(
      "設定 - Orbit Mail",
    );
  });
});
