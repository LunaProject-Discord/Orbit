/**
 * 追加も削除も無いフォルダの軽い同期 (syncUnchangedMailbox) を、実際の PostgreSQL と、
 * IMAP サーバーを真似た簡単な相手で確かめる。DATABASE_URL が無い環境では実行しない。
 */
import {
  type Database,
  mailboxes,
  messageMailboxes,
  messages,
} from "@orbit/db";
import { eq } from "drizzle-orm";
import type { ImapFlow } from "imapflow";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  createTestDatabase,
  insertAccount,
  insertUser,
  type TestDatabase,
} from "./calendar/testing/test-db.js";
import { syncMailbox } from "./mailbox-sync.js";

type Stored = { flags: Set<string>; modseq: bigint };

/** フォルダ 1 つ分の IMAP サーバーの真似。受けた命令を calls に残す。 */
class FakeServer {
  readonly items = new Map<number, Stored>();
  uidNext = 1;
  highestModseq = 1n;
  /** SELECT の応答の値を覚えたままにする (IDLE 中の imapflow と同じく、UIDNEXT が古くなる)。 */
  staleUidNext: number | null = null;
  calls: string[] = [];

  add(flags: string[] = []) {
    this.highestModseq += 1n;
    this.items.set(this.uidNext, {
      flags: new Set(flags),
      modseq: this.highestModseq,
    });
    return this.uidNext++;
  }

  setFlags(uid: number, flags: string[]) {
    this.highestModseq += 1n;
    this.items.set(uid, { flags: new Set(flags), modseq: this.highestModseq });
  }

  remove(uid: number) {
    this.items.delete(uid);
  }

  client(): ImapFlow {
    const server = this;
    const fake = {
      get mailbox() {
        return {
          path: "INBOX",
          uidValidity: 1n,
          uidNext: server.staleUidNext ?? server.uidNext,
          exists: server.items.size,
          highestModseq: server.highestModseq,
          noModseq: false,
        };
      },
      async search() {
        server.calls.push("search");
        return [...server.items.keys()];
      },
      async *fetch(
        range: string | number[],
        query: { envelope?: boolean },
        options: { changedSince?: bigint },
      ) {
        let uids: number[];
        if (Array.isArray(range)) {
          server.calls.push("fetch:new");
          uids = range;
        } else if (range === "1:*") {
          server.calls.push(
            options.changedSince === undefined
              ? "fetch:flags:all"
              : "fetch:flags:changed",
          );
          uids = [...server.items.keys()];
        } else {
          server.calls.push("fetch:tail");
          const from = Number(range.split(":")[0]);
          const max = Math.max(...server.items.keys());
          // 「*」はいちばん大きい UID。範囲の両端は入れ替わってもよい (RFC 3501)。
          const [low, high] = from <= max ? [from, max] : [max, from];
          uids = [...server.items.keys()].filter(
            (uid) => uid >= low && uid <= high,
          );
        }
        for (const uid of uids) {
          const item = server.items.get(uid);
          if (!item) continue;
          if (
            options.changedSince !== undefined &&
            item.modseq <= options.changedSince
          ) {
            continue;
          }
          yield {
            uid,
            flags: item.flags,
            modseq: item.modseq,
            ...(query.envelope
              ? {
                  envelope: {
                    subject: `件名 ${uid}`,
                    messageId: `<m${uid}@example.com>`,
                    from: [{ name: "差出人", address: "from@example.com" }],
                  },
                  internalDate: new Date(Date.UTC(2026, 0, 1, 0, uid)),
                  size: 100,
                }
              : {}),
          };
        }
      },
    };
    return fake as unknown as ImapFlow;
  }
}

const adminUrl = process.env.DATABASE_URL;

describe.skipIf(!adminUrl)("追加も削除も無いフォルダの同期", () => {
  let test: TestDatabase;
  let db: Database;
  let userId: string;
  let account: { id: string; userId: string };
  let mailboxId: string;
  let server: FakeServer;

  beforeAll(async () => {
    test = await createTestDatabase(adminUrl as string, "orbit_unchanged");
    db = test.db;
    userId = await insertUser(db, "unchanged@example.com");
  });

  afterAll(async () => {
    await test?.drop();
  });

  beforeEach(async () => {
    const row = await insertAccount(db, userId, {
      provider: "generic",
      authType: "password",
      protocol: "imap",
    });
    account = { id: row.id, userId };
    const [box] = await db
      .insert(mailboxes)
      .values({
        accountId: account.id,
        path: "INBOX",
        name: "INBOX",
        specialUse: "inbox",
      })
      .returning({ id: mailboxes.id });
    mailboxId = box?.id as string;
    server = new FakeServer();
    for (let i = 0; i < 5; i++) server.add();
    // 最初の同期は全件を突き合わせる。
    await syncMailbox(db, server.client(), account, "INBOX");
    server.calls = [];
  });

  const sync = () => syncMailbox(db, server.client(), account, "INBOX");

  const seenByUid = async () => {
    const rows = await db
      .select({ uid: messageMailboxes.uid, seen: messages.seen })
      .from(messageMailboxes)
      .innerJoin(messages, eq(messages.id, messageMailboxes.messageId))
      .where(eq(messageMailboxes.mailboxId, mailboxId));
    return new Map(rows.map((row) => [Number(row.uid), row.seen]));
  };

  it("何も変わっていなければ、UID の一覧を取り寄せない", async () => {
    const result = await sync();
    expect(result).toMatchObject({ added: 0, removed: 0, complete: true });
    expect(server.calls).toEqual(["fetch:tail", "fetch:flags:changed"]);
  });

  it("フラグの変化だけなら、変わった分だけを取り込む", async () => {
    server.setFlags(2, ["\\Seen"]);
    server.setFlags(4, ["\\Seen"]);
    await sync();
    expect(server.calls).toEqual(["fetch:tail", "fetch:flags:changed"]);
    const seen = await seenByUid();
    expect([...seen].filter(([, value]) => value).map(([uid]) => uid)).toEqual(
      expect.arrayContaining([2, 4]),
    );
    expect([...seen.values()].filter(Boolean)).toHaveLength(2);
    const [box] = await db
      .select({ highestModseq: mailboxes.highestModseq })
      .from(mailboxes)
      .where(eq(mailboxes.id, mailboxId));
    expect(box?.highestModseq).toBe(server.highestModseq);

    // 取り込み済みの変化は、次の同期では届かない。
    server.calls = [];
    await sync();
    expect(server.calls).toEqual(["fetch:tail", "fetch:flags:changed"]);
  });

  it("新しいメールが届いていれば、全件を突き合わせて取り込む", async () => {
    server.add();
    const result = await sync();
    expect(result.added).toBe(1);
    expect(server.calls).toContain("search");
    expect((await seenByUid()).size).toBe(6);
  });

  it("メールが消えていれば、全件を突き合わせて消す", async () => {
    server.remove(3);
    const result = await sync();
    expect(result.removed).toBe(1);
    expect(server.calls).toContain("search");
    expect([...(await seenByUid()).keys()].sort()).toEqual([1, 2, 4, 5]);
  });

  it("1 通消えて 1 通届き、覚えている UIDNEXT が古いままでも見逃さない", async () => {
    // フォルダを開いたまま通知を待っている間は、接続が覚えている UIDNEXT が古くなる。
    server.staleUidNext = server.uidNext;
    server.remove(1);
    server.add();
    const result = await sync();
    expect(result).toMatchObject({ added: 1, removed: 1 });
    expect([...(await seenByUid()).keys()].sort()).toEqual([2, 3, 4, 5, 6]);
  });

  it("変更番号を持たない状態 (操作の失敗で取り消したあと) では、全件を突き合わせる", async () => {
    await db
      .update(mailboxes)
      .set({ highestModseq: null })
      .where(eq(mailboxes.id, mailboxId));
    server.setFlags(5, ["\\Seen"]);
    await sync();
    expect(server.calls).toEqual(["search", "fetch:flags:all"]);
    expect((await seenByUid()).get(5)).toBe(true);
  });
});
