import { rm } from "node:fs/promises";
import { join } from "node:path";
import { attachmentsDir, CHANNEL_ACCOUNTS } from "@orbit/core";
import { type Database, users } from "@orbit/db";
import { eq, sql } from "drizzle-orm";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * 利用者を消す (本人の「アカウントを削除」と、管理画面の削除が使う)。
 *
 * users の行を消すと、外部キーの ON DELETE CASCADE で、その人のメールアカウント
 * (フォルダ・メール・下書き・送信待ち)、カレンダーと予定、連絡先、設定、セッション、
 * パスキー、2 段階認証、通知の送り先などがまとめて消える。発行した招待の「使った人」は空になる。
 * メールサーバー・カレンダーのサービスにある原本には触らない。
 *
 * 消したら同期ワーカーに知らせ、接続を止めさせる。添付ファイルの置き場の、その人のディレクトリも消す。
 * いなければ false。
 */
export async function deleteUser(
  db: Database,
  userId: string,
  options: { attachmentsDir?: string } = {},
): Promise<boolean> {
  const deleted = await db.transaction(async (tx) => {
    // 無効化 (disableUser) やセッションの作成と競合しないよう、先に行を押さえる。
    const [row] = await tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.id, userId))
      .for("update");
    if (!row) return false;
    await tx.delete(users).where(eq(users.id, userId));
    // メールとカレンダーの同期ワーカーは、この知らせを受けると DB の一覧と見比べて、
    // 無くなったアカウントの接続を止める (中身は見ない)。
    await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${userId})`);
    return true;
  });
  if (!deleted) return false;
  // 添付ファイルは <置き場>/<利用者の ID>/ の下にある。消せなくても、置いてから一定の時間が
  // 過ぎれば定期の掃除 (sweepAttachments) が消すので、削除そのものは成功とする。
  if (UUID.test(userId)) {
    await rm(join(options.attachmentsDir ?? attachmentsDir(), userId), {
      recursive: true,
      force: true,
    }).catch((error: unknown) => {
      console.error(
        `削除した利用者の添付ファイルを消せませんでした (${userId}):`,
        error instanceof Error ? error.message : error,
      );
    });
  }
  return true;
}
