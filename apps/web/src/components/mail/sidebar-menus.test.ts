import { describe, expect, it, vi } from "vitest";
import {
  type SidebarOrderHandlers,
  saveSidebarOrder,
} from "@/components/mail/sidebar-menus";

function handlers() {
  return {
    onReorderAccounts: vi.fn(),
    onReorderMailboxes: vi.fn(),
    onReorderViews: vi.fn(),
    categoryActions: { onReorder: vi.fn(), onReorderSections: vi.fn() },
  } satisfies SidebarOrderHandlers;
}

const all = {
  accountIds: ["a1", "a2", "a3", "a4"],
  viewKeys: ["inbox", "starred", "u1", "u2"],
};

describe("サイドバーの並び替えの保存 (広げたサイドバーと帯のポップアップで共通)", () => {
  it("カテゴリの中のアカウントは、全体の並びの同じ位置に入れ直す", () => {
    const h = handlers();
    saveSidebarOrder("account", ["a4", "a2"], all, h);
    expect(h.onReorderAccounts).toHaveBeenCalledWith(["a1", "a4", "a3", "a2"]);
    expect(h.categoryActions.onReorderSections).not.toHaveBeenCalled();
  });

  it("カテゴリの中の上部の項目は、見えている項目の並びに入れ直す", () => {
    const h = handlers();
    saveSidebarOrder("view", ["u2", "u1"], all, h);
    expect(h.onReorderViews).toHaveBeenCalledWith([
      "inbox",
      "starred",
      "u2",
      "u1",
    ]);
  });

  it("カテゴリとアカウントを混ぜた並びでは、アカウントの順が変わったときだけアカウントも保存する", () => {
    const h = handlers();
    saveSidebarOrder("sections", ["c1", "a1", "a3"], all, h);
    expect(h.onReorderAccounts).not.toHaveBeenCalled();
    expect(h.categoryActions.onReorderSections).toHaveBeenCalledWith([
      "c1",
      "a1",
      "a3",
    ]);

    saveSidebarOrder("sections", ["a3", "c1", "a1"], all, h);
    expect(h.onReorderAccounts).toHaveBeenCalledWith(["a3", "a2", "a1", "a4"]);
  });

  it("フォルダとカテゴリは、渡された順をそのまま保存する", () => {
    const h = handlers();
    saveSidebarOrder("mailbox", ["m2", "m1"], all, h);
    expect(h.onReorderMailboxes).toHaveBeenCalledWith(["m2", "m1"]);
    saveSidebarOrder("category", ["c2", "c1"], all, h);
    expect(h.categoryActions.onReorder).toHaveBeenCalledWith(["c2", "c1"]);
  });
});
