import { describe, expect, it } from "vitest";
import {
  higherImageLevel,
  initialImageLevel,
  shouldAskToRemember,
} from "@/lib/remote-image-level";

const base = {
  junk: false,
  senderAllowed: false,
  senderWarned: false,
};

describe("initialImageLevel", () => {
  it("すべて表示の設定では、迷惑メールでもすべて表示する", () => {
    expect(initialImageLevel({ ...base, mode: "all" })).toBe("all");
    expect(
      initialImageLevel({
        ...base,
        mode: "all",
        junk: true,
        senderWarned: true,
      }),
    ).toBe("all");
  });

  it("自動では、迷惑メールは表示せず、それ以外は追跡用の画像を外して表示する", () => {
    expect(initialImageLevel({ ...base, mode: "auto" })).toBe("filtered");
    expect(
      initialImageLevel({ ...base, mode: "auto", senderWarned: true }),
    ).toBe("filtered");
    expect(initialImageLevel({ ...base, mode: "auto", junk: true })).toBe(
      "none",
    );
    expect(
      initialImageLevel({
        ...base,
        mode: "auto",
        junk: true,
        senderAllowed: true,
      }),
    ).toBe("none");
  });

  it("常に確認では、許可した差出人で、迷惑メールでなく、警告が無いときだけ表示する", () => {
    expect(initialImageLevel({ ...base, mode: "confirm" })).toBe("none");
    expect(
      initialImageLevel({ ...base, mode: "confirm", senderAllowed: true }),
    ).toBe("filtered");
    expect(
      initialImageLevel({
        ...base,
        mode: "confirm",
        senderAllowed: true,
        senderWarned: true,
      }),
    ).toBe("none");
    expect(
      initialImageLevel({
        ...base,
        mode: "confirm",
        senderAllowed: true,
        junk: true,
      }),
    ).toBe("none");
  });
});

describe("higherImageLevel", () => {
  it("高いほうを返す", () => {
    expect(higherImageLevel("none", "filtered")).toBe("filtered");
    expect(higherImageLevel("all", "filtered")).toBe("all");
    expect(higherImageLevel("filtered", "none")).toBe("filtered");
  });
});

describe("shouldAskToRemember", () => {
  const input = {
    ...base,
    mode: "confirm" as const,
    address: "news@example.com",
  };

  it("常に確認の設定で、まだ許可していない差出人のときに聞く", () => {
    expect(shouldAskToRemember(input)).toBe(true);
  });

  it("ほかの設定、迷惑メール、警告、許可済み、アドレスが無いときは聞かない", () => {
    expect(shouldAskToRemember({ ...input, mode: "auto" })).toBe(false);
    expect(shouldAskToRemember({ ...input, junk: true })).toBe(false);
    expect(shouldAskToRemember({ ...input, senderWarned: true })).toBe(false);
    expect(shouldAskToRemember({ ...input, senderAllowed: true })).toBe(false);
    expect(shouldAskToRemember({ ...input, address: null })).toBe(false);
  });
});
