import {
  type AccountPhotoImage,
  accountPhotoHash,
  CHANNEL_CHANGES,
  type ChangeNotification,
  downloadGooglePicture,
  fetchGooglePictureUrl,
  fetchMicrosoftPhoto,
} from "@orbit/core";
import { and, eq, sql } from "drizzle-orm";
import type { Database } from "./index.js";
import { accountPhotos, accounts, changes } from "./schema.js";

type Db = Database;

/** 写真を取得元に確かめ直す間隔。 */
export const ACCOUNT_PHOTO_TTL_MS = 24 * 60 * 60 * 1000;

/** 写真を取りに行く先と、そのアクセストークン。 */
export type AccountPhotoSource =
  | { kind: "microsoft"; accessToken: string }
  | { kind: "google"; accessToken: string };

/**
 * 写真を確かめ直す頃か (まだ一度も取っていないか、前に確かめてから ACCOUNT_PHOTO_TTL_MS たった)。
 * 利用者が画像を載せたアカウントは、取得元に確かめない。
 */
export async function accountPhotoDue(
  db: Db,
  accountId: string,
  now = Date.now(),
): Promise<boolean> {
  const [row] = await db
    .select({
      source: accountPhotos.source,
      fetchedAt: accountPhotos.fetchedAt,
    })
    .from(accountPhotos)
    .where(eq(accountPhotos.accountId, accountId));
  if (row?.source === "upload") return false;
  return !row || now - row.fetchedAt.getTime() >= ACCOUNT_PHOTO_TTL_MS;
}

/**
 * アカウントのプロフィール写真を取得元から取り直して保存する。中身が変わったら
 * accounts.photo_hash を書き換え、変更履歴 (account の upsert) を残して端末に知らせる。
 * 取得に失敗したら投げる (保存してあった写真はそのまま残る)。
 * 戻り値は、写真 (の有無) が変わったか。
 */
export async function refreshAccountPhoto(
  db: Db,
  account: { id: string; userId: string },
  source: AccountPhotoSource,
  fetchFn: typeof fetch = fetch,
): Promise<boolean> {
  const [current] = await db
    .select({
      source: accountPhotos.source,
      remoteTag: accountPhotos.remoteTag,
      hash: accountPhotos.hash,
    })
    .from(accountPhotos)
    .where(eq(accountPhotos.accountId, account.id));
  // 利用者が載せた画像は、Google / Microsoft の写真で上書きしない。
  if (current?.source === "upload") return false;

  let image: AccountPhotoImage | null;
  let remoteTag: string | null = null;
  if (source.kind === "microsoft") {
    image = await fetchMicrosoftPhoto(source.accessToken, fetchFn);
  } else {
    remoteTag = await fetchGooglePictureUrl(source.accessToken, fetchFn);
    if (
      remoteTag !== null &&
      current?.remoteTag === remoteTag &&
      current.hash
    ) {
      // 写真の URL が変わっていなければ、画像は取り直さない。
      await db
        .update(accountPhotos)
        .set({ fetchedAt: new Date() })
        .where(eq(accountPhotos.accountId, account.id));
      return false;
    }
    image = remoteTag ? await downloadGooglePicture(remoteTag, fetchFn) : null;
  }
  return await saveAccountPhoto(db, account, {
    source: source.kind,
    image,
    remoteTag,
  });
}

/** 写真を保存する。中身が変わったら accounts.photo_hash を書き換えて端末に知らせる。 */
export async function saveAccountPhoto(
  db: Db,
  account: { id: string; userId: string },
  photo: {
    source: "microsoft" | "google" | "upload";
    image: AccountPhotoImage | null;
    remoteTag: string | null;
  },
): Promise<boolean> {
  const hash = photo.image ? accountPhotoHash(photo.image.data) : null;
  const values = {
    source: photo.source,
    contentType: photo.image?.contentType ?? null,
    data: photo.image?.data ?? null,
    hash,
    remoteTag: photo.remoteTag,
    fetchedAt: new Date(),
  };
  const photoSource = hash ? photo.source : null;
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .select({
        photoHash: accounts.photoHash,
        photoSource: accounts.photoSource,
      })
      .from(accounts)
      .where(eq(accounts.id, account.id))
      .for("update");
    // 取得している間にアカウントが消された。
    if (!row) return false;
    if (photo.source !== "upload") {
      // 取得している間に利用者が画像を載せたら、そちらを残す。
      const [kept] = await tx
        .select({ source: accountPhotos.source })
        .from(accountPhotos)
        .where(eq(accountPhotos.accountId, account.id));
      if (kept?.source === "upload") return false;
    }
    await tx
      .insert(accountPhotos)
      .values({ accountId: account.id, ...values })
      .onConflictDoUpdate({ target: accountPhotos.accountId, set: values });
    if (row.photoHash === hash && row.photoSource === photoSource) return false;
    await tx
      .update(accounts)
      .set({ photoHash: hash, photoSource })
      .where(eq(accounts.id, account.id));
    await recordAccountChange(tx, account);
    return true;
  });
}

/**
 * 利用者が載せた画像を外す。Google / Microsoft のアカウントは、次に確かめるときに
 * 取得元の写真に戻る。外すものが無ければ false。
 */
export async function removeUploadedAccountPhoto(
  db: Db,
  account: { id: string; userId: string },
): Promise<boolean> {
  return await db.transaction(async (tx) => {
    const removed = await tx
      .delete(accountPhotos)
      .where(
        and(
          eq(accountPhotos.accountId, account.id),
          eq(accountPhotos.source, "upload"),
        ),
      )
      .returning({ accountId: accountPhotos.accountId });
    if (removed.length === 0) return false;
    await tx
      .update(accounts)
      .set({ photoHash: null, photoSource: null })
      .where(eq(accounts.id, account.id));
    await recordAccountChange(tx, account);
    return true;
  });
}

type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** アカウントが変わったことを変更履歴に残し、端末に知らせる。 */
async function recordAccountChange(
  tx: Tx,
  account: { id: string; userId: string },
) {
  const [change] = await tx
    .insert(changes)
    .values({
      userId: account.userId,
      entity: "account",
      entityId: account.id,
      op: "upsert",
    })
    .returning({ seq: changes.seq });
  if (change) {
    const payload: ChangeNotification = {
      userId: account.userId,
      seq: change.seq.toString(),
    };
    await tx.execute(
      sql`select pg_notify(${CHANNEL_CHANGES}, ${JSON.stringify(payload)})`,
    );
  }
}
