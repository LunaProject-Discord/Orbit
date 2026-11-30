// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Account, MailboxSummary } from "@/lib/api";
import {
  clearOffline,
  closeOffline,
  listAccounts,
  listAllMailboxes,
  loadSavedSidebar,
  openOffline,
  peekSidebar,
} from "@/lib/offline";
import { MemoryStore } from "@/lib/offline/store";

const api = vi.hoisted(() => ({
  listAccounts: vi.fn(),
  listAllMailboxes: vi.fn(),
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  listAccounts: api.listAccounts,
  listAllMailboxes: api.listAllMailboxes,
}));

const account = (id: string): Account =>
  ({ id, email: `${id}@example.com`, displayName: id }) as Account;
const mailbox = (id: string): MailboxSummary =>
  ({ id, accountId: "a", path: id, name: id }) as MailboxSummary;

/** 保存は待たずに行われるので、終わるまで少し待つ。 */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("サイドバーをすぐ描くための、保存済みのアカウントとフォルダ", () => {
  let store: MemoryStore;

  beforeEach(async () => {
    window.localStorage.clear();
    store = new MemoryStore();
    api.listAccounts.mockReset();
    api.listAllMailboxes.mockReset();
    await openOffline("u1", async () => store);
  });

  afterEach(() => {
    closeOffline();
  });

  it("保存が無ければ null", async () => {
    expect(peekSidebar()).toBeNull();
    expect(await loadSavedSidebar()).toBeNull();
  });

  it("取得した一覧は、待たずに読める", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    api.listAllMailboxes.mockResolvedValue([mailbox("inbox")]);
    await listAccounts();
    expect(peekSidebar()).toEqual({
      accounts: [account("a")],
      mailboxes: null,
    });
    await listAllMailboxes();
    expect(peekSidebar()?.mailboxes).toEqual([mailbox("inbox")]);
  });

  it("開き直したあとは、端末の保存先から読む", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    api.listAllMailboxes.mockResolvedValue([mailbox("inbox")]);
    await listAccounts();
    await listAllMailboxes();
    await settle();
    // 画面を読み込み直した (メモリー上の控えは消える)。待たずに読める控えも無い場合。
    closeOffline();
    window.localStorage.clear();
    await openOffline("u1", async () => store);
    expect(peekSidebar()).toBeNull();
    const saved = await loadSavedSidebar();
    expect(saved?.accounts).toEqual([account("a")]);
    expect(saved?.mailboxes?.map((item) => item.id)).toEqual(["inbox"]);
  });

  it("アカウントだけ先に届いても、フォルダは端末の保存先から読む", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    api.listAllMailboxes.mockResolvedValue([mailbox("inbox")]);
    await listAllMailboxes();
    await settle();
    closeOffline();
    window.localStorage.clear();
    await openOffline("u1", async () => store);
    // 読み込み直したあと、アカウントの一覧だけがサーバーから届いた。
    await listAccounts();
    expect(peekSidebar()?.mailboxes).toBeNull();
    const saved = await loadSavedSidebar();
    expect(saved?.accounts).toEqual([account("a")]);
    expect(saved?.mailboxes?.map((item) => item.id)).toEqual(["inbox"]);
  });

  it("読み込み直しても、保存先を開くのを待たずに読める", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    api.listAllMailboxes.mockResolvedValue([mailbox("inbox")]);
    await listAccounts();
    await listAllMailboxes();
    closeOffline();
    void openOffline("u1", async () => store);
    expect(peekSidebar()).toEqual({
      accounts: [account("a")],
      mailboxes: [mailbox("inbox")],
    });
  });

  it("ほかの利用者の控えは出さない", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    await listAccounts();
    closeOffline();
    void openOffline("u2", async () => new MemoryStore());
    expect(peekSidebar()).toBeNull();
  });

  it("ログアウトで控えを消す", async () => {
    api.listAccounts.mockResolvedValue([account("a")]);
    await listAccounts();
    await clearOffline("u1");
    void openOffline("u1", async () => new MemoryStore());
    expect(peekSidebar()).toBeNull();
  });

  it("アカウントが 1 つも無い一覧は、保存が無いのと同じに扱う", async () => {
    api.listAccounts.mockResolvedValue([]);
    await listAccounts();
    await settle();
    expect(peekSidebar()).toBeNull();
    expect(await loadSavedSidebar()).toBeNull();
  });
});
