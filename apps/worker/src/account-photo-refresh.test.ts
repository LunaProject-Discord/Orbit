import type { Database } from "@orbit/db";
import { beforeEach, describe, expect, it, vi } from "vitest";

const due = vi.fn<() => Promise<boolean>>();
const refresh = vi.fn<() => Promise<boolean>>();
vi.mock("@orbit/db", () => ({
  accountPhotoDue: () => due(),
  refreshAccountPhoto: () => refresh(),
}));

const { ACCOUNT_PHOTO_RETRY_MS, AccountPhotoRefresher } = await import(
  "./account-photo-refresh.js"
);

const account = { id: "a", userId: "u", email: "me@example.com" };
const db = {} as Database;

describe("AccountPhotoRefresher", () => {
  beforeEach(() => {
    due.mockReset().mockResolvedValue(true);
    refresh.mockReset().mockResolvedValue(true);
  });

  it("確かめる頃なら取り直し、続けて呼ばれても間隔を空ける", async () => {
    const source = vi.fn(async () => ({
      kind: "microsoft" as const,
      accessToken: "t",
    }));
    const refresher = new AccountPhotoRefresher(db, account, source);
    await refresher.maybeRefresh(1_000);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(refresher.maybeRefresh(2_000)).toBeNull();
    await refresher.maybeRefresh(1_000 + ACCOUNT_PHOTO_RETRY_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("DB の写真が新しければ、トークンも取らない", async () => {
    due.mockResolvedValue(false);
    const source = vi.fn(async () => null);
    await new AccountPhotoRefresher(db, account, source).maybeRefresh(0);
    expect(source).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it("写真を取れないアカウント (source が null) と失敗は、同期を止めない", async () => {
    await new AccountPhotoRefresher(db, account, async () => null).maybeRefresh(
      0,
    );
    expect(refresh).not.toHaveBeenCalled();
    refresh.mockRejectedValue(new Error("HTTP 503"));
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    await new AccountPhotoRefresher(db, account, async () => ({
      kind: "google",
      accessToken: "t",
    })).maybeRefresh(0);
    expect(log).toHaveBeenCalledWith(expect.stringContaining("HTTP 503"));
    log.mockRestore();
  });
});
