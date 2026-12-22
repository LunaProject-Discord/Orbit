import { describe, expect, it } from "vitest";
import { widgetSourceGroups, widgetSourceKey } from "./widget-sources.js";

const WORK = "00000000-0000-4000-8000-00000000000a";
const HOME = "00000000-0000-4000-8000-00000000000b";
const SHOP = "00000000-0000-4000-8000-00000000000c";
const CATEGORY = "00000000-0000-4000-8000-0000000000c1";
const FOLDER = "00000000-0000-4000-8000-0000000000f1";

const account = (id: string, displayName: string | null) => ({
  id,
  displayName,
  email: `${id.at(-1)}@example.com`,
});
const inbox = (accountId: string) => ({
  id: `inbox-${accountId.at(-1)}`,
  accountId,
  parentId: null,
  name: "INBOX",
  displayName: null,
  specialUse: "inbox" as const,
  sortOrder: null,
});
const accounts = [
  account(WORK, "仕事"),
  account(HOME, null),
  account(SHOP, "店"),
];
const mailboxes = accounts.map((item) => inbox(item.id));
const layout = {
  order: [],
  hidden: [],
  builtins: {},
  categories: [],
  sectionOrder: [],
};
const outline = (groups: ReturnType<typeof widgetSourceGroups>) =>
  groups.map((group) => [
    group.category,
    group.title,
    group.items.map((item) => item.title).join(" "),
  ]);

describe("widgetSourceGroups", () => {
  it("サイドバーと同じく、カテゴリの位置にまとめて並べる", () => {
    const groups = widgetSourceGroups({
      accounts,
      mailboxes,
      folders: [{ id: FOLDER, name: "請求" }],
      layout: {
        ...layout,
        order: [FOLDER, "starred"],
        builtins: { starred: { name: "あとで", icon: null, color: null } },
        categories: [{ id: CATEGORY, name: "会社", items: [WORK, FOLDER] }],
        sectionOrder: [HOME, CATEGORY, SHOP],
      },
    });
    expect(outline(groups)).toEqual([
      [null, null, "あとで すべての受信トレイ"],
      [null, "b@example.com", "受信トレイ"],
      ["会社", null, "請求"],
      ["会社", "仕事", "受信トレイ"],
      [null, "店", "受信トレイ"],
    ]);
    expect(groups.map((group) => group.detail)).toEqual([
      null,
      null,
      null,
      "a@example.com",
      "c@example.com",
    ]);
  });

  it("隠した項目は出さない (すべての受信トレイは残す)", () => {
    const groups = widgetSourceGroups({
      accounts: [],
      mailboxes: [],
      folders: [{ id: FOLDER, name: "請求" }],
      layout: { ...layout, hidden: ["inbox", "starred", FOLDER] },
    });
    expect(outline(groups)).toEqual([[null, null, "すべての受信トレイ"]]);
  });

  it("下書きを除き、親のすぐ下に子を並べる。親をたどると戻るフォルダも出す", () => {
    const box = (id: string, values: object) => ({
      ...inbox(WORK),
      id,
      name: id,
      specialUse: null,
      ...values,
    });
    const [group] = widgetSourceGroups({
      accounts: [account(WORK, "仕事")],
      mailboxes: [
        box("い", { parentId: "あ" }),
        box("輪1", { parentId: "輪2" }),
        box("輪2", { parentId: "輪1" }),
        box("あ", {}),
        box("下書き", { specialUse: "drafts" }),
        box("先頭", { sortOrder: 0 }),
        inbox(WORK),
      ],
      folders: [],
      layout: null,
    }).slice(1);
    expect(group?.items.map((item) => [item.title, item.depth])).toEqual([
      ["先頭", 0],
      ["受信トレイ", 0],
      ["あ", 0],
      ["い", 1],
      ["輪1", 0],
      ["輪2", 1],
    ]);
  });
});

describe("widgetSourceKey", () => {
  it("決まった形だけを受け付ける", () => {
    expect(widgetSourceKey.parse(`mailbox:${WORK.toUpperCase()}`)).toEqual({
      kind: "mailbox",
      id: WORK,
    });
    expect(widgetSourceKey.parse("starred")).toEqual({ kind: "starred" });
    for (const value of ["", "drafts", "mailbox:", "inbox:1", `x:${WORK}`]) {
      expect(widgetSourceKey.safeParse(value).success).toBe(false);
    }
  });
});
