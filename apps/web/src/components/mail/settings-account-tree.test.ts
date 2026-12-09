import { describe, expect, it } from "vitest";
import { accountTree } from "@/components/mail/settings-view";
import type { Account } from "@/lib/api";

function account(id: string, sharedParentId?: string): Account {
  return { id, sharedParentId: sharedParentId ?? null } as unknown as Account;
}

describe("設定のアカウントの一覧の並び", () => {
  it("共有メールボックスを親のすぐ下に字下げして並べる", () => {
    const rows = accountTree([
      account("a"),
      account("b"),
      account("shared-a", "a"),
      account("c"),
    ]);
    expect(rows.map((row) => [row.account.id, row.nested])).toEqual([
      ["a", false],
      ["shared-a", true],
      ["b", false],
      ["c", false],
    ]);
  });

  it("親が一覧に無い共有メールボックスは、ふつうの段に置く", () => {
    const rows = accountTree([account("a"), account("shared-x", "x")]);
    expect(rows.map((row) => [row.account.id, row.nested])).toEqual([
      ["a", false],
      ["shared-x", false],
    ]);
  });
});
