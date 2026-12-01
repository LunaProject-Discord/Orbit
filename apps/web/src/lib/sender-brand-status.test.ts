import type { SenderBrandListStatus } from "@orbit/core/sender-brands";
import { describe, expect, it } from "vitest";
import { formatFullDate } from "@/lib/format";
import { senderBrandListText } from "./sender-brand-status";

const status = (
  over: Partial<SenderBrandListStatus> = {},
): SenderBrandListStatus => ({
  source: "fetched",
  count: 27,
  updates: true,
  fetchedAt: "2026-12-01T00:00:00.000Z",
  checkedAt: "2026-12-02T00:00:00.000Z",
  lastError: null,
  ...over,
});

describe("なりすましの判定に使う一覧の状態の文", () => {
  it("取得した一覧は、数と最終更新を出す", () => {
    const at = formatFullDate("2026-12-01T00:00:00.000Z");
    expect(senderBrandListText(status())).toBe(
      `判定には、サーバーが取得した一覧 (27 件、最終更新: ${at}) を使っています。`,
    );
    expect(
      senderBrandListText(status({ lastError: "接続できませんでした。" })),
    ).toBe(
      `判定には、サーバーが取得した一覧 (27 件、最終更新: ${at}) を使っています。その後の更新は取得できていません。理由: 接続できませんでした。`,
    );
  });

  it("組み込みの一覧は、取得できていない理由か、取得しない設定であることを添える", () => {
    const builtin = { source: "builtin", count: 25, fetchedAt: null } as const;
    expect(senderBrandListText(status(builtin))).toBe(
      "判定には、サーバーに組み込まれた一覧 (25 件) を使っています。新しい一覧は、まだ取得できていません。",
    );
    expect(
      senderBrandListText(
        status({ ...builtin, lastError: "取得できませんでした (HTTP 404)。" }),
      ),
    ).toBe(
      "判定には、サーバーに組み込まれた一覧 (25 件) を使っています。新しい一覧は取得できていません。理由: 取得できませんでした (HTTP 404)。",
    );
    expect(senderBrandListText(status({ ...builtin, updates: false }))).toBe(
      "判定には、サーバーに組み込まれた一覧 (25 件) を使っています。このサーバーは、新しい一覧を取得しない設定です。",
    );
  });
});
