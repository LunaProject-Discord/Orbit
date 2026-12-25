import {
  accountLockKey,
  EVENT_OUTBOX_KINDS,
  IMIP_OUTBOX_KIND,
  type OutboxOperation,
  type OutboxTarget,
} from "@orbit/core";
import { accounts, type Database, mailboxes, outbox } from "@orbit/db";
import {
  and,
  asc,
  eq,
  inArray,
  lt,
  lte,
  notInArray,
  or,
  type SQL,
  sql,
} from "drizzle-orm";
import { recordChanges, type Tx } from "./changes.js";
import { dropPendingPlacements } from "./mailbox-store.js";

/** 一時的な失敗 (接続が切れたなど) でやり直す回数の上限。超えたら失敗として扱う。 */
const MAX_ATTEMPTS = 5;
/** 反映済みの記録を残す期間。この間は同じ操作が再送されても二重に実行しない。 */
const KEEP_DONE_MS = 7 * 24 * 60 * 60_000;

/**
 * 反映した結果。failed はやり直しても成功しない失敗 (サーバーに拒否されたなど)。
 * 接続が切れたなどの一時的な失敗は、例外を投げて知らせる。
 */
export type OutboxResult = { ok: true } | { ok: false; reason: string };

export type OutboxExecutor = (
  operation: OutboxOperation,
) => Promise<OutboxResult>;

type OutboxRow = typeof outbox.$inferSelect;

function toOperation(row: OutboxRow): OutboxOperation | null {
  // 送信 (send、imip_send) は processSends が別に扱うので、ここには来ない。
  if (row.kind === "send" || row.kind === IMIP_OUTBOX_KIND) return null;
  return { kind: row.kind, payload: row.payload } as OutboxOperation;
}

/** 1 回にまとめて反映する対象 (メール) の数の上限。 */
const MAX_BATCH_TARGETS = 500;

/** 既読・スターの変更の内容。同じ内容の操作どうしは、1 回にまとめて反映できる。 */
type QueuedRow = { kind: string; payload: Record<string, unknown> };

function flagSignature(row: QueuedRow): string | null {
  if (row.kind !== "set_flags") return null;
  const { seen, flagged, answered } = row.payload as {
    seen?: boolean;
    flagged?: boolean;
    answered?: boolean;
  };
  return JSON.stringify([seen ?? null, flagged ?? null, answered ?? null]);
}

function targetsOf(row: QueuedRow): OutboxTarget[] {
  return (row.payload.targets ?? []) as OutboxTarget[];
}

/**
 * 受け付けた順のまま、続けて並んだ同じ内容の既読・スターの変更をひとまとまりにする。
 * メールを 1 通ずつ続けて既読にすると操作が 1 通ごとに積まれるが、メールサーバーへは
 * 1 回の命令で送れる (1 通ごとに送ると、数が多いほど反映に時間がかかる)。
 */
export function groupOutboxRows<T extends QueuedRow>(rows: T[]): T[][] {
  const groups: T[][] = [];
  let signature: string | null = null;
  let size = 0;
  for (const row of rows) {
    const next = flagSignature(row);
    const count = targetsOf(row).length;
    const last = groups.at(-1);
    if (
      last &&
      next !== null &&
      next === signature &&
      size + count <= MAX_BATCH_TARGETS
    ) {
      last.push(row);
      size += count;
    } else {
      groups.push([row]);
      size = count;
    }
    signature = next;
  }
  return groups;
}

/**
 * アカウントの送信待ちキューを、受け付けた順にプロバイダへ反映する。
 * 一時的な失敗では例外を投げて止まり (順番を保つため後続も実行しない)、
 * 呼び出し側の再接続のあとで続きからやり直す。
 * 戻り値の done は反映できた件数、failed は失敗として確定した件数、
 * structural は反映できたうち、メールの場所やフォルダを変えた操作 (既読・スター以外) の件数。
 */
export async function processOutbox(
  db: Database,
  accountId: string,
  execute: OutboxExecutor,
  log: (message: string) => void,
): Promise<{ done: number; failed: number; structural: number }> {
  const rows = await db
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.accountId, accountId),
        // メールの送信 (招待メールを含む) は processSends が別に扱う。
        notInArray(outbox.kind, ["send", IMIP_OUTBOX_KIND]),
        // 予定の書き戻しは、カレンダーの同期 (calendar/outbox.ts) が扱う。
        notInArray(outbox.kind, [...EVENT_OUTBOX_KINDS]),
        inArray(outbox.status, ["pending", "processing"]),
      ),
    )
    .orderBy(asc(outbox.createdAt), asc(outbox.id));
  let done = 0;
  let failed = 0;
  let structural = 0;

  /** 操作 1 件を反映する。 */
  const processRow = async (row: OutboxRow) => {
    const operation = toOperation(row);
    let result: OutboxResult;
    if (!operation) {
      result = { ok: false, reason: `未対応の操作です: ${row.kind}` };
    } else {
      await db
        .update(outbox)
        .set({ status: "processing", attempts: row.attempts + 1 })
        .where(eq(outbox.id, row.id));
      try {
        result = await execute(operation);
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        if (row.attempts + 1 < MAX_ATTEMPTS) {
          await db
            .update(outbox)
            .set({ status: "pending", lastError: reason })
            .where(eq(outbox.id, row.id));
          throw error;
        }
        result = { ok: false, reason };
      }
    }

    if (result.ok) {
      await db
        .update(outbox)
        .set({ status: "done", lastError: null })
        .where(eq(outbox.id, row.id));
      done++;
      if (row.kind !== "set_flags") structural++;
      return;
    }
    failed++;
    log(`操作 (${row.kind}) を反映できませんでした: ${result.reason}`);
    const reason = result.reason;
    await db.transaction(async (tx) => {
      await lockAccount(tx, accountId);
      await tx
        .update(outbox)
        .set({ status: "failed", lastError: reason })
        .where(eq(outbox.id, row.id));
      // 先に DB へ反映した内容を取り消す。対象のフォルダを次の同期で
      // 全件突き合わせることで、サーバーの実際の状態に戻す。
      const mailboxIds = [
        ...new Set(targetsOf(row).map((target) => target.mailboxId)),
      ];
      if (mailboxIds.length > 0) {
        await tx
          .update(mailboxes)
          .set({ highestModseq: null, syncState: null })
          .where(
            and(
              eq(mailboxes.accountId, accountId),
              inArray(mailboxes.id, mailboxIds),
            ),
          );
      }
      // 失敗したことを端末へ知らせる (画面に通知を出し、やり直せるようにする)。
      const [account] = await tx
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(eq(accounts.id, accountId));
      if (account && row.kind === "move") {
        // 移動先に先に置いた所在を外す (移動元は上の突き合わせで戻る)。
        const destination = (
          row.payload as { destination?: { mailboxId?: string } }
        ).destination;
        if (destination?.mailboxId) {
          await dropPendingPlacements(
            tx,
            { id: accountId, userId: account.userId },
            destination.mailboxId,
            [...new Set(targetsOf(row).map((target) => target.messageId))],
          );
        }
      }
      if (account) {
        await recordChanges(tx, account.userId, "account", "upsert", [
          accountId,
        ]);
      }
    });
  };

  /**
   * 同じ内容の既読・スターの変更をまとめて 1 回で反映する。反映できたら true。
   * サーバーに拒否されたときと、やり直しの上限に達した操作があるときは false を返し、
   * 呼び出し側が 1 件ずつ反映し直す (どの操作が失敗したかを、操作ごとに確かめるため)。
   */
  const processGroup = async (group: OutboxRow[]): Promise<boolean> => {
    const first = group[0];
    if (!first) return true;
    if (group.some((row) => row.attempts + 1 >= MAX_ATTEMPTS)) return false;
    const operation = {
      kind: "set_flags",
      payload: { ...first.payload, targets: group.flatMap(targetsOf) },
    } as OutboxOperation;
    const ids = group.map((row) => row.id);
    await db
      .update(outbox)
      .set({ status: "processing", attempts: sql`${outbox.attempts} + 1` })
      .where(inArray(outbox.id, ids));
    let result: OutboxResult;
    try {
      result = await execute(operation);
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      await db
        .update(outbox)
        .set({ status: "pending", lastError: reason })
        .where(inArray(outbox.id, ids));
      throw error;
    }
    if (!result.ok) return false;
    await db
      .update(outbox)
      .set({ status: "done", lastError: null })
      .where(inArray(outbox.id, ids));
    done += group.length;
    return true;
  };

  for (const group of groupOutboxRows(rows)) {
    if (group.length > 1 && (await processGroup(group))) continue;
    for (const row of group) await processRow(row);
  }

  // 反映済みの記録と、やり直されないまま残った失敗の記録は、期間を過ぎたら消す
  // (送信の失敗は、利用者が破棄するまで残す)。
  await db.delete(outbox).where(
    and(
      eq(outbox.accountId, accountId),
      // 招待メール (imip_send) の記録は processSends が消す (失敗は event_conflicts から参照する)。
      notInArray(outbox.kind, ["send", IMIP_OUTBOX_KIND]),
      notInArray(outbox.kind, [...EVENT_OUTBOX_KINDS]),
      inArray(outbox.status, ["done", "failed"]),
      lt(outbox.updatedAt, new Date(Date.now() - KEEP_DONE_MS)),
    ),
  );
  return { done, failed, structural };
}

/**
 * 反映待ちの操作があるアカウントの ID。通知の取りこぼしに備えた確認に使う。
 * scope が mail ならメールの操作 (送信を含む)、calendar なら予定の書き戻し (event_*) だけを数える。
 */
export async function accountsWithPendingOutbox(
  db: Database,
  scope: "mail" | "calendar" = "mail",
): Promise<string[]> {
  const kinds: SQL =
    scope === "calendar"
      ? inArray(outbox.kind, [...EVENT_OUTBOX_KINDS])
      : notInArray(outbox.kind, [...EVENT_OUTBOX_KINDS]);
  const rows = await db
    .selectDistinct({ accountId: outbox.accountId })
    .from(outbox)
    // 予約送信ややり直し待ちで、まだ時刻になっていないものは数えない
    // (毎回の確認でそのアカウントの同期を起こさないため)。
    .where(
      and(
        kinds,
        or(
          eq(outbox.status, "processing"),
          and(eq(outbox.status, "pending"), lte(outbox.runAfter, new Date())),
        ),
      ),
    );
  return rows.map((row) => row.accountId);
}

/** 操作の受け付け (API) と順番に実行するための、アカウント単位のロック。 */
export async function lockAccount(tx: Tx, accountId: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${accountLockKey(accountId)}, 0))`,
  );
}

/**
 * まだプロバイダへ反映していない操作の対象。同期の結果を書き込むとき、
 * これに当たるものは上書きしない (先に DB へ反映した内容を古い状態で戻さないため)。
 */
export type PendingGuard = {
  /** 既読やスターを変更中のメッセージ (messages.id)。 */
  flagMessageIds: Set<string>;
  /** 移動・削除中の UID (フォルダの ID ごと)。IMAP 用。 */
  removedUids: Map<string, Set<number>>;
  /** 既読やスターを変更中の、プロバイダ側のメッセージ ID。Graph 用。 */
  flagProviderIds: Set<string>;
  /** 移動・削除中の、プロバイダ側のメッセージ ID。Graph 用。 */
  removedProviderIds: Set<string>;
};

export function buildPendingGuard(
  rows: { kind: string; payload: Record<string, unknown> }[],
): PendingGuard {
  const guard: PendingGuard = {
    flagMessageIds: new Set(),
    removedUids: new Map(),
    flagProviderIds: new Set(),
    removedProviderIds: new Set(),
  };
  for (const row of rows) {
    const targets = (row.payload.targets ?? []) as OutboxTarget[];
    for (const target of targets) {
      if (row.kind === "set_flags") {
        guard.flagMessageIds.add(target.messageId);
        if (target.providerMessageId) {
          guard.flagProviderIds.add(target.providerMessageId);
        }
      } else if (row.kind === "move" || row.kind === "delete") {
        if (target.providerMessageId) {
          guard.removedProviderIds.add(target.providerMessageId);
        }
        if (target.uid !== null) {
          let uids = guard.removedUids.get(target.mailboxId);
          if (!uids) {
            uids = new Set();
            guard.removedUids.set(target.mailboxId, uids);
          }
          uids.add(Number(target.uid));
        }
      }
    }
  }
  return guard;
}

/**
 * アカウントのロックを取り、反映待ちの操作の対象を返す。
 * 同期の結果を書き込むトランザクションの最初に呼ぶ。
 */
export async function loadPendingGuard(
  tx: Tx,
  accountId: string,
): Promise<PendingGuard> {
  await lockAccount(tx, accountId);
  const rows = await tx
    .select({ kind: outbox.kind, payload: outbox.payload })
    .from(outbox)
    .where(
      and(
        eq(outbox.accountId, accountId),
        inArray(outbox.status, ["pending", "processing"]),
      ),
    );
  return buildPendingGuard(rows);
}
