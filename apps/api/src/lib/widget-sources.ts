import {
  accounts,
  type Database,
  mailboxes,
  sidebarLayouts,
  unifiedFolders,
} from "@orbit/db";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { BUILTIN_VIEWS } from "./unified.js";

/**
 * 「メール」のウィジェットに出すフォルダ (出すもの)。ウィジェットごとに、端末が key を覚える。
 *
 *   inbox           すべての受信トレイ
 *   starred         スター付き
 *   unified:<ID>    統合フォルダ
 *   mailbox:<ID>    アカウントのフォルダ
 *
 * 選ぶ画面に並べる順は、メールのサイドバーに見えている順 (apps/web の lib/unified.ts の sidebarEntries、
 * lib/sidebar-categories.ts の orderSections、lib/mailboxes.ts の buildMailboxTree) と同じにする。
 */

const UUID =
  "[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}";

export type WidgetSourceKey =
  | { kind: "inbox" }
  | { kind: "starred" }
  | { kind: "unified"; id: string }
  | { kind: "mailbox"; id: string };

export const widgetSourceKey = z
  .string()
  .regex(new RegExp(`^(inbox|starred|(unified|mailbox):${UUID})$`))
  .transform((value): WidgetSourceKey => {
    const [kind, id] = value.split(":");
    return id === undefined
      ? { kind: kind as "inbox" | "starred" }
      : { kind: kind as "unified" | "mailbox", id: id.toLowerCase() };
  });

/** 初めからある項目のうち、ウィジェットに出せるもの (下書きと送信待ちは、届いたメールではないので除く)。 */
const VIEW_LABELS = {
  inbox: "すべての受信トレイ",
  starred: "スター付き",
} as const;
type View = keyof typeof VIEW_LABELS;
const isView = (key: string): key is View => key in VIEW_LABELS;

const ROLE_LABELS = {
  inbox: "受信トレイ",
  flagged: "スター付き",
  drafts: "下書き",
  sent: "送信済み",
  archive: "アーカイブ",
  all: "すべてのメール",
  junk: "迷惑メール",
  trash: "ごみ箱",
} as const;
type Role = keyof typeof ROLE_LABELS;
const ROLE_ORDER = Object.keys(ROLE_LABELS) as Role[];

type MailboxRow = Pick<
  typeof mailboxes.$inferSelect,
  | "id"
  | "accountId"
  | "parentId"
  | "name"
  | "displayName"
  | "specialUse"
  | "sortOrder"
>;

const mailboxTitle = (
  mailbox: Pick<MailboxRow, "name" | "displayName" | "specialUse">,
) =>
  mailbox.displayName ||
  (mailbox.specialUse && ROLE_LABELS[mailbox.specialUse]) ||
  mailbox.name;

const accountTitle = (account: { displayName: string | null; email: string }) =>
  account.displayName || account.email;

/** ウィジェットの見出しと、押したときに開く画面。 */
export type WidgetSource = {
  title: string;
  /** フォルダのアカウントの名前。複数のアカウントをまとめたものなら null。 */
  account: string | null;
  role: Role | null;
  /** 画面の URL (apps/web の lib/route.ts)。 */
  path: string;
};

/** 選んであるフォルダ。消えていれば (またはほかの利用者のものなら) null。 */
export async function describeWidgetSource(
  db: Database,
  userId: string,
  key: WidgetSourceKey,
): Promise<WidgetSource | null> {
  if (key.kind === "unified") {
    const [row] = await db
      .select({ name: unifiedFolders.name })
      .from(unifiedFolders)
      .where(
        and(eq(unifiedFolders.id, key.id), eq(unifiedFolders.userId, userId)),
      );
    return row
      ? {
          title: row.name,
          account: null,
          role: null,
          path: `/mail/unified/${key.id}`,
        }
      : null;
  }
  if (key.kind === "mailbox") {
    const [row] = await db
      .select({
        name: mailboxes.name,
        displayName: mailboxes.displayName,
        specialUse: mailboxes.specialUse,
        accountId: accounts.id,
        accountName: accounts.displayName,
        email: accounts.email,
      })
      .from(mailboxes)
      .innerJoin(accounts, eq(accounts.id, mailboxes.accountId))
      .where(and(eq(mailboxes.id, key.id), eq(accounts.userId, userId)));
    return row
      ? {
          title: mailboxTitle(row),
          account: accountTitle({
            displayName: row.accountName,
            email: row.email,
          }),
          role: row.specialUse,
          path: `/mail/accounts/${row.accountId}/folders/${key.id}`,
        }
      : null;
  }
  const [layout] = await db
    .select({ builtins: sidebarLayouts.builtins })
    .from(sidebarLayouts)
    .where(eq(sidebarLayouts.userId, userId));
  return {
    title: layout?.builtins[key.kind]?.name || VIEW_LABELS[key.kind],
    account: null,
    role: null,
    path: key.kind === "starred" ? "/mail/starred" : "/mail",
  };
}

/** 選ぶ画面の 1 行。 */
export type WidgetSourceItem = {
  key: string;
  title: string;
  /** 絵を選ぶための種類。 */
  role: Role | "unified" | null;
  /** 階層の深さ (最上位は 0)。 */
  depth: number;
};

/** 選ぶ画面のまとまり (上部の項目か、アカウント 1 つ)。 */
export type WidgetSourceGroup = {
  /** 入っているサイドバーのカテゴリの名前。 */
  category: string | null;
  /** アカウントの名前。上部の項目のまとまりなら null。 */
  title: string | null;
  /** アカウントのアドレス (名前を付けていないアカウントでは、title と同じなので null)。 */
  detail: string | null;
  items: WidgetSourceItem[];
};

const byOrder = (a: number | null, b: number | null) =>
  (a ?? Number.MAX_SAFE_INTEGER) - (b ?? Number.MAX_SAFE_INTEGER);

/** アカウント 1 つのフォルダを、親のすぐ下に子が来る順に並べる。下書きは出さない。 */
export function mailboxItems(rows: MailboxRow[]): WidgetSourceItem[] {
  const ids = new Set(rows.map((row) => row.id));
  const roleOrder = (row: MailboxRow) =>
    row.specialUse ? ROLE_ORDER.indexOf(row.specialUse) : ROLE_ORDER.length;
  const sorted = [...rows].sort(
    (a, b) =>
      byOrder(a.sortOrder, b.sortOrder) ||
      roleOrder(a) - roleOrder(b) ||
      mailboxTitle(a).localeCompare(mailboxTitle(b), "ja"),
  );
  const items: WidgetSourceItem[] = [];
  const placed = new Set<string>();
  const place = (row: MailboxRow, depth: number) => {
    if (placed.has(row.id)) return;
    placed.add(row.id);
    if (row.specialUse !== "drafts") {
      items.push({
        key: `mailbox:${row.id}`,
        title: mailboxTitle(row),
        role: row.specialUse,
        depth,
      });
    }
    for (const child of sorted) {
      if (child.parentId === row.id) place(child, depth + 1);
    }
  };
  for (const row of sorted) {
    if (!row.parentId || !ids.has(row.parentId)) place(row, 0);
  }
  // 親をたどると自分に戻る (壊れたデータ) ものも、最上位に出す。
  for (const row of sorted) place(row, 0);
  return items;
}

type SidebarInput = {
  accounts: Pick<
    typeof accounts.$inferSelect,
    "id" | "displayName" | "email"
  >[];
  mailboxes: MailboxRow[];
  folders: { id: string; name: string }[];
  layout: Pick<
    typeof sidebarLayouts.$inferSelect,
    "order" | "hidden" | "builtins" | "categories" | "sectionOrder"
  > | null;
};

/** サイドバーに見えている順に、まとまりへ分ける。accounts はアカウントの並び順で渡す。 */
export function widgetSourceGroups(input: SidebarInput): WidgetSourceGroup[] {
  const { layout } = input;
  const categories = layout?.categories ?? [];
  const categoryOf = new Map<string, string>();
  for (const category of categories) {
    for (const key of category.items) {
      if (!categoryOf.has(key)) categoryOf.set(key, category.id);
    }
  }

  const folders = new Map(input.folders.map((folder) => [folder.id, folder]));
  const hidden = new Set(layout?.hidden ?? []);
  // 「すべての受信トレイ」は選び直すときの初めの選択肢なので、サイドバーで隠していても出す。
  hidden.delete("inbox");
  const keys = new Set([
    ...(layout?.order ?? []),
    ...BUILTIN_VIEWS,
    ...input.folders.map((folder) => folder.id),
  ]);
  const views = [...keys].flatMap((key) => {
    if (hidden.has(key)) return [];
    const folder = folders.get(key);
    const item: WidgetSourceItem | null = isView(key)
      ? {
          key,
          title: layout?.builtins[key]?.name || VIEW_LABELS[key],
          role: key === "inbox" ? "inbox" : "flagged",
          depth: 0,
        }
      : folder
        ? {
            key: `unified:${folder.id}`,
            title: folder.name,
            role: "unified",
            depth: 0,
          }
        : null;
    return item ? [{ category: categoryOf.get(key) ?? null, item }] : [];
  });

  const viewGroup = (
    id: string | null,
    category: string | null,
  ): WidgetSourceGroup[] => {
    const items = views.flatMap((view) =>
      view.category === id ? [view.item] : [],
    );
    return items.length > 0
      ? [{ category, title: null, detail: null, items }]
      : [];
  };
  const accountGroup = (
    account: SidebarInput["accounts"][number],
    category: string | null,
  ): WidgetSourceGroup[] => {
    const items = mailboxItems(
      input.mailboxes.filter((mailbox) => mailbox.accountId === account.id),
    );
    if (items.length === 0) return [];
    return [
      {
        category,
        title: accountTitle(account),
        detail: account.displayName ? account.email : null,
        items,
      },
    ];
  };

  // カテゴリなしのアカウントとカテゴリの混ぜた並び。sectionOrder は、どの位置がアカウントで
  // どの位置がカテゴリかだけに使う (並びはそれぞれの順のまま)。
  const loose = input.accounts.filter((account) => !categoryOf.has(account.id));
  const looseIds = new Set(loose.map((account) => account.id));
  const categoryIds = new Set(categories.map((category) => category.id));
  const slots = [...new Set(layout?.sectionOrder ?? [])].flatMap((id) =>
    looseIds.has(id) ? ["account"] : categoryIds.has(id) ? ["category"] : [],
  );
  const accountQueue = loose.map((account) => accountGroup(account, null));
  const categoryQueue = categories.map((category) => [
    ...viewGroup(category.id, category.name),
    ...input.accounts
      .filter((account) => categoryOf.get(account.id) === category.id)
      .flatMap((account) => accountGroup(account, category.name)),
  ]);
  const sections = slots.flatMap((slot) =>
    slot === "account"
      ? (accountQueue.shift() ?? [])
      : (categoryQueue.shift() ?? []),
  );
  return [
    ...viewGroup(null, null),
    ...sections,
    ...accountQueue.flat(),
    ...categoryQueue.flat(),
  ];
}

/** ウィジェットに出せるフォルダの一覧。メールをオフにしたアカウントは除く。 */
export async function listWidgetSources(
  db: Database,
  userId: string,
): Promise<WidgetSourceGroup[]> {
  const [accountRows, mailboxRows, folders, [layout]] = await Promise.all([
    db
      .select({
        id: accounts.id,
        displayName: accounts.displayName,
        email: accounts.email,
        sortOrder: accounts.sortOrder,
        createdAt: accounts.createdAt,
      })
      .from(accounts)
      .where(and(eq(accounts.userId, userId), eq(accounts.mailEnabled, true))),
    db
      .select({
        id: mailboxes.id,
        accountId: mailboxes.accountId,
        parentId: mailboxes.parentId,
        name: mailboxes.name,
        displayName: mailboxes.displayName,
        specialUse: mailboxes.specialUse,
        sortOrder: mailboxes.sortOrder,
      })
      .from(mailboxes)
      .innerJoin(accounts, eq(accounts.id, mailboxes.accountId))
      .where(eq(accounts.userId, userId)),
    db
      .select({ id: unifiedFolders.id, name: unifiedFolders.name })
      .from(unifiedFolders)
      .where(eq(unifiedFolders.userId, userId))
      .orderBy(asc(unifiedFolders.createdAt), asc(unifiedFolders.id)),
    db.select().from(sidebarLayouts).where(eq(sidebarLayouts.userId, userId)),
  ]);
  accountRows.sort(
    (a, b) =>
      byOrder(a.sortOrder, b.sortOrder) ||
      new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime(),
  );
  return widgetSourceGroups({
    accounts: accountRows,
    mailboxes: mailboxRows,
    folders,
    layout: layout ?? null,
  });
}
