import {
  type AccountPhotoSource,
  accountPhotoDue,
  type Database,
  refreshAccountPhoto,
} from "@orbit/db";

/** 写真の確認を試す間隔の下限。失敗しても、これより短い間隔では取りに行かない。 */
export const ACCOUNT_PHOTO_RETRY_MS = 6 * 60 * 60 * 1000;

/**
 * 同期中のアカウントのプロフィール写真を、1 日に 1 回ほど取得元に確かめ直す。
 * 同期と同じアクセストークンを使い、写真のためだけにトークンを取り直さない。
 * 写真は同期に関係しないので、失敗はログに残すだけにする。
 */
export class AccountPhotoRefresher {
  private triedAt = Number.NEGATIVE_INFINITY;
  private running = false;

  constructor(
    private readonly db: Database,
    private readonly account: { id: string; userId: string; email: string },
    /** 取りに行く先とアクセストークン。写真を取れないアカウントなら null。 */
    private readonly source: () => Promise<AccountPhotoSource | null>,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** 確かめる頃なら、裏で写真を取り直す。待たずに戻る。 */
  maybeRefresh(now = Date.now()): Promise<void> | null {
    if (this.running || now - this.triedAt < ACCOUNT_PHOTO_RETRY_MS) {
      return null;
    }
    this.triedAt = now;
    this.running = true;
    return this.run()
      .catch((error) => {
        console.log(
          `[${this.account.email}] プロフィール写真を取得できませんでした: ${
            error instanceof Error ? error.message : String(error)
          }`,
        );
      })
      .finally(() => {
        this.running = false;
      });
  }

  private async run() {
    if (!(await accountPhotoDue(this.db, this.account.id))) return;
    const source = await this.source();
    if (!source) return;
    const changed = await refreshAccountPhoto(
      this.db,
      this.account,
      source,
      this.fetchFn,
    );
    if (changed) {
      console.log(`[${this.account.email}] プロフィール写真を更新しました`);
    }
  }
}
