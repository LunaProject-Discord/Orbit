import { describe, expect, it } from "vitest";
import { invitationState, usesLabel } from "./invitation-settings";

describe("招待の状態", () => {
  const now = Date.parse("2026-11-23T12:00:00Z");
  const at = (offsetMs: number) => new Date(now + offsetMs).toISOString();

  it("期限内で回数が残っていれば、有効", () => {
    expect(
      invitationState({ uses: 0, maxUses: 1, expiresAt: at(1) }, now),
    ).toBe("active");
    expect(
      invitationState({ uses: 4, maxUses: 5, expiresAt: at(1) }, now),
    ).toBe("active");
  });

  it("無期限・無制限なら、いつまでも有効", () => {
    expect(
      invitationState({ uses: 1000, maxUses: null, expiresAt: null }, now),
    ).toBe("active");
  });

  it("期限を過ぎたら、期限切れ (ちょうどの時刻も含む)", () => {
    expect(
      invitationState({ uses: 0, maxUses: 1, expiresAt: at(0) }, now),
    ).toBe("expired");
    expect(
      invitationState({ uses: 2, maxUses: null, expiresAt: at(-1) }, now),
    ).toBe("expired");
  });

  it("回数を使い切った招待は、期限を過ぎても使い切り", () => {
    expect(
      invitationState({ uses: 1, maxUses: 1, expiresAt: at(-1) }, now),
    ).toBe("used-up");
    expect(
      invitationState({ uses: 10, maxUses: 10, expiresAt: null }, now),
    ).toBe("used-up");
  });
});

describe("使用数の表示", () => {
  it("上限があれば「使った回数 / 上限」", () => {
    expect(usesLabel({ uses: 3, maxUses: 10 })).toBe("3 / 10 回使用");
  });

  it("無制限なら、上限なしと添える", () => {
    expect(usesLabel({ uses: 3, maxUses: null })).toBe("3 回使用 (上限なし)");
  });
});
