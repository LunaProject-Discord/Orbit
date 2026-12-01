import { zValidator } from "@hono/zod-validator";
import {
  CHANNEL_CHANGES,
  type ChangeNotification,
  cleanImageSender,
  IMAGE_SENDER_KINDS,
  type ImageFilterListStatus,
  type ImageSender,
  type RemoteImageSettings,
} from "@orbit/core";
import {
  type Database,
  imageAllowedSenders,
  imageFilterLists,
} from "@orbit/db";
import { and, asc, count, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";

/** 1 人が持てる「画像を常に表示する差出人」の数。 */
export const MAX_IMAGE_SENDERS = 1000;

const idParam = z.object({ id: z.uuid() });

const senderBody = z.object({
  kind: z.enum(IMAGE_SENDER_KINDS),
  value: z.string().max(1000),
});

const senderColumns = {
  id: imageAllowedSenders.id,
  kind: imageAllowedSenders.kind,
  value: imageAllowedSenders.value,
  createdAt: imageAllowedSenders.createdAt,
};

type SenderRow = {
  id: string;
  kind: ImageSender["kind"];
  value: string;
  createdAt: Date;
};

const toSender = (row: SenderRow): ImageSender => ({
  ...row,
  createdAt: row.createdAt.toISOString(),
});

/** 利用者のほかの端末に、設定を取得し直すきっかけを送る (変更履歴には載せない)。 */
async function announce(db: Database, userId: string) {
  const payload: ChangeNotification = { userId, seq: "resync" };
  await db.execute(
    sql`select pg_notify(${CHANNEL_CHANGES}, ${JSON.stringify(payload)})`,
  );
}

/**
 * メール本文の外部の画像の設定 (docs/remote-images.md)。画像を常に表示する差出人
 * (アドレス単位・ドメイン単位、どの端末でも共通) と、フィルタリングリストの状態。
 * 表示の設定 (自動 / すべて表示 / 常に確認) そのものは端末ごとなので、ここには無い。
 */
export function remoteImageRoutes({ db }: Pick<RouteDeps, "db">) {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const [senders, lists] = await Promise.all([
      db
        .select(senderColumns)
        .from(imageAllowedSenders)
        .where(eq(imageAllowedSenders.userId, c.var.user.id))
        .orderBy(
          asc(imageAllowedSenders.createdAt),
          asc(imageAllowedSenders.id),
        ),
      // 本文 (content) は返さない。
      db
        .select({
          url: imageFilterLists.url,
          title: imageFilterLists.title,
          fetchedAt: imageFilterLists.fetchedAt,
          rules: imageFilterLists.rules,
          lastError: imageFilterLists.lastError,
        })
        .from(imageFilterLists)
        .orderBy(asc(imageFilterLists.url)),
    ]);
    return c.json({
      senders: senders.map(toSender),
      lists: lists.map(
        (list): ImageFilterListStatus => ({
          ...list,
          fetchedAt: list.fetchedAt?.toISOString() ?? null,
        }),
      ),
    } satisfies RemoteImageSettings);
  });

  /** 画像を常に表示する差出人を足す。同じものが既にあれば、それを返す。 */
  app.post("/senders", zValidator("json", senderBody), async (c) => {
    const { kind, value: raw } = c.req.valid("json");
    const userId = c.var.user.id;
    const value = cleanImageSender(kind, raw);
    if (value === null) {
      return c.json({ error: "invalid_sender" }, 400);
    }
    const same = and(
      eq(imageAllowedSenders.userId, userId),
      eq(imageAllowedSenders.kind, kind),
      eq(imageAllowedSenders.value, value),
    );
    const [existing] = await db
      .select(senderColumns)
      .from(imageAllowedSenders)
      .where(same);
    if (existing) return c.json({ sender: toSender(existing) });
    const [row] = await db
      .select({ total: count() })
      .from(imageAllowedSenders)
      .where(eq(imageAllowedSenders.userId, userId));
    if ((row?.total ?? 0) >= MAX_IMAGE_SENDERS) {
      return c.json({ error: "too_many_senders" }, 409);
    }
    const [inserted] = await db
      .insert(imageAllowedSenders)
      .values({ userId, kind, value })
      .onConflictDoNothing({
        target: [
          imageAllowedSenders.userId,
          imageAllowedSenders.kind,
          imageAllowedSenders.value,
        ],
      })
      .returning(senderColumns);
    // 同時に足されていたら、そちらを返す。
    const sender =
      inserted ??
      (await db.select(senderColumns).from(imageAllowedSenders).where(same))[0];
    if (!sender) return c.json({ error: "not_found" }, 404);
    if (inserted) await announce(db, userId);
    return c.json({ sender: toSender(sender) }, inserted ? 201 : 200);
  });

  /** 画像を常に表示する差出人を外す (自分のものだけ)。 */
  app.delete("/senders/:id", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const userId = c.var.user.id;
    const deleted = await db
      .delete(imageAllowedSenders)
      .where(
        and(
          eq(imageAllowedSenders.id, id),
          eq(imageAllowedSenders.userId, userId),
        ),
      )
      .returning({ id: imageAllowedSenders.id });
    if (deleted.length === 0) {
      return c.json({ error: "not_found" }, 404);
    }
    await announce(db, userId);
    return c.body(null, 204);
  });

  return app;
}
