import { describe, expect, it } from "vitest";
import type { Account, SidebarCategory, UnifiedFolder } from "@/lib/api";
import {
  addCategory,
  assignCategory,
  categoryOf,
  groupSidebar,
  mergeSubsetOrder,
  orderSections,
  pruneCategories,
  removeCategory,
  renameCategory,
  reorderCategories,
  sectionsByCategory,
  sidebarAccountOrder,
} from "@/lib/sidebar-categories";
import { emptyUnifiedFilters, emptyUnifiedScope } from "@/lib/unified";

const account = (id: string) => ({ id }) as Account;
const folder = (id: string): UnifiedFolder => ({
  id,
  name: id,
  icon: null,
  color: null,
  scope: emptyUnifiedScope,
  filters: emptyUnifiedFilters,
  createdAt: "2026-11-24T00:00:00Z",
  unreadCount: 0,
});

const work: SidebarCategory = { id: "c1", name: "仕事", items: ["a2", "f1"] };
const home: SidebarCategory = { id: "c2", name: "個人", items: ["starred"] };

describe("groupSidebar", () => {
  it("カテゴリに入れた項目を、それぞれの見出しの下へ分ける", () => {
    const groups = groupSidebar(
      {
        folders: [folder("f1"), folder("f2")],
        layout: { order: [], hidden: [] },
        categories: [work, home],
      },
      [account("a1"), account("a2"), account("a3")],
    );
    expect(groups.views.map((entry) => entry.key)).toEqual([
      "inbox",
      "drafts",
      "outgoing",
      "f2",
    ]);
    expect(groups.accounts.map((item) => item.id)).toEqual(["a1", "a3"]);
    expect(
      groups.categories.map((group) => ({
        id: group.category.id,
        views: group.views.map((entry) => entry.key),
        accounts: group.accounts.map((item) => item.id),
      })),
    ).toEqual([
      { id: "c1", views: ["f1"], accounts: ["a2"] },
      { id: "c2", views: ["starred"], accounts: [] },
    ]);
  });

  it("隠した項目と、無くなった項目は出さない", () => {
    const groups = groupSidebar(
      {
        folders: [],
        layout: { order: [], hidden: ["starred"] },
        categories: [{ id: "c1", name: "仕事", items: ["starred", "gone"] }],
      },
      [],
    );
    expect(groups.categories[0]?.views).toEqual([]);
    expect(groups.categories[0]?.accounts).toEqual([]);
  });
});

describe("カテゴリの変更", () => {
  it("項目を別のカテゴリへ移し、元のカテゴリから外す", () => {
    const next = assignCategory([work, home], "a2", "c2");
    expect(next[0]?.items).toEqual(["f1"]);
    expect(next[1]?.items).toEqual(["starred", "a2"]);
    expect(categoryOf(next, "a2")).toBe("c2");
  });

  it("null ならカテゴリから外す", () => {
    const next = assignCategory([work, home], "f1", null);
    expect(categoryOf(next, "f1")).toBeNull();
    expect(next[0]?.items).toEqual(["a2"]);
  });

  it("作ったカテゴリへ項目を移せる", () => {
    const next = addCategory([work], { id: "c3", name: " 趣味 " }, "a2");
    expect(next).toEqual([
      { ...work, items: ["f1"] },
      { id: "c3", name: "趣味", items: ["a2"] },
    ]);
  });

  it("名前の変更・削除・並べ替え", () => {
    expect(renameCategory([work], "c1", " 会社 ")[0]?.name).toBe("会社");
    expect(removeCategory([work, home], "c1")).toEqual([home]);
    expect(
      reorderCategories([work, home], ["c2", "c1"]).map((item) => item.id),
    ).toEqual(["c2", "c1"]);
  });

  it("無くなった項目を取り除く (変わらなければ同じ配列)", () => {
    const list = [work, home];
    expect(pruneCategories(list, new Set(["a2", "f1", "starred"]))).toBe(list);
    expect(pruneCategories(list, new Set(["a2", "starred"]))[0]?.items).toEqual(
      ["a2"],
    );
  });
});

describe("mergeSubsetOrder", () => {
  it("一部を並び替えた結果を、全体の並びに戻す", () => {
    expect(mergeSubsetOrder(["a", "b", "c", "d", "e"], ["d", "b"])).toEqual([
      "a",
      "d",
      "c",
      "b",
      "e",
    ]);
  });
});

describe("orderSections", () => {
  const groups = groupSidebar(
    {
      folders: [],
      layout: { order: [], hidden: [] },
      categories: [work, home],
    },
    [account("a1"), account("a2"), account("a3")],
  );
  const keys = (order: string[]) =>
    orderSections(groups, order).map((section) => section.key);

  it("並びが無ければ、アカウントの下にカテゴリ", () => {
    expect(keys([])).toEqual(["a1", "a3", "c1", "c2"]);
  });

  it("カテゴリをアカウントより上に置ける", () => {
    expect(keys(["c1", "a1", "c2", "a3"])).toEqual(["c1", "a1", "c2", "a3"]);
  });

  it("アカウントどうし・カテゴリどうしの順番は、それぞれの並び順に従う", () => {
    expect(keys(["c2", "a3", "c1", "a1"])).toEqual(["c1", "a1", "c2", "a3"]);
  });

  it("載っていない分は後ろに足し、無くなった ID は無視する", () => {
    expect(keys(["c1", "gone"])).toEqual(["c1", "a1", "a3", "c2"]);
  });
});

describe("sidebarAccountOrder", () => {
  const ordered = (
    id: string,
    sortOrder: number | null,
    mailEnabled = true,
  ): Account =>
    ({
      id,
      sortOrder,
      mailEnabled,
      createdAt: `2026-12-0${sortOrder ?? 9}T00:00:00Z`,
    }) as Account;
  const all = [
    ordered("a3", 2),
    ordered("a1", 0),
    ordered("a4", 3),
    ordered("a2", 1),
  ];
  const ids = (list: Account[]) => list.map((item) => item.id);
  const inWork: SidebarCategory = {
    id: "c1",
    name: "仕事",
    items: ["a1", "a3"],
  };

  it("カテゴリが無ければ、アカウントの並び順", () => {
    expect(ids(sidebarAccountOrder(all, null))).toEqual([
      "a1",
      "a2",
      "a3",
      "a4",
    ]);
    expect(
      ids(sidebarAccountOrder(all, { categories: [], sectionOrder: [] })),
    ).toEqual(["a1", "a2", "a3", "a4"]);
  });

  it("カテゴリに入れたアカウントは、サイドバーのカテゴリの位置に並ぶ", () => {
    // 並びが無ければ、カテゴリなしのアカウントの下にカテゴリ。
    expect(
      ids(sidebarAccountOrder(all, { categories: [inWork], sectionOrder: [] })),
    ).toEqual(["a2", "a4", "a1", "a3"]);
    // カテゴリをアカウントの間に置いたとき。
    expect(
      ids(
        sidebarAccountOrder(all, {
          categories: [inWork],
          sectionOrder: ["a2", "c1", "a4"],
        }),
      ),
    ).toEqual(["a2", "a1", "a3", "a4"]);
  });

  it("サイドバーに出ないアカウントは、並び順の位置に残す", () => {
    const withHidden = [...all, ordered("x", 1.5, false)];
    expect(
      ids(
        sidebarAccountOrder(withHidden, {
          categories: [inWork],
          sectionOrder: ["a2", "c1", "a4"],
        }),
      ),
    ).toEqual(["a2", "a1", "x", "a3", "a4"]);
  });

  it("サイドバーの組み立てと同じ順になる", () => {
    const order = { categories: [inWork], sectionOrder: ["c1", "a4", "a2"] };
    const groups = groupSidebar(
      { folders: [], layout: { order: [], hidden: [] }, ...order },
      ids(sidebarAccountOrder(all, null)).map(
        (id) => all.find((item) => item.id === id) as Account,
      ),
    );
    const shown = orderSections(groups, order.sectionOrder).flatMap(
      (section) =>
        section.kind === "account"
          ? [section.account.id]
          : section.group.accounts.map((item) => item.id),
    );
    expect(ids(sidebarAccountOrder(all, order))).toEqual(shown);
  });
});

describe("sectionsByCategory", () => {
  const item = (id: string, mailEnabled = true) =>
    ({ id, mailEnabled }) as Account;
  const work: SidebarCategory = { id: "c1", name: "仕事", items: ["a2", "a3"] };
  const summary = (list: ReturnType<typeof sectionsByCategory<Account>>) =>
    list.map((section) => [
      section.category?.name ?? null,
      section.items.map((entry) => entry.id),
    ]);

  it("カテゴリが無ければ 1 つのまとまり", () => {
    expect(
      summary(sectionsByCategory([item("a1"), item("a2")], (a) => a, [])),
    ).toEqual([[null, ["a1", "a2"]]]);
  });

  it("カテゴリは最初のアカウントの位置に 1 つ、その前後のカテゴリなしは別のまとまり", () => {
    expect(
      summary(
        sectionsByCategory(
          [item("a1"), item("a2"), item("x", false), item("a3"), item("a4")],
          (a) => a,
          [work],
        ),
      ),
    ).toEqual([
      [null, ["a1"]],
      ["仕事", ["a2", "a3"]],
      [null, ["x", "a4"]],
    ]);
  });

  it("メールをオフにしたアカウントはカテゴリに入れない", () => {
    expect(
      summary(sectionsByCategory([item("a2", false)], (a) => a, [work])),
    ).toEqual([[null, ["a2"]]]);
  });
});
