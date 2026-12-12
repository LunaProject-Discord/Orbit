import { describe, expect, it } from "vitest";
import { uidNextToStore, uidValidityUpdate } from "./mailbox-sync.js";

describe("uidValidityUpdate", () => {
  it("最初の同期では、取り込む前に UIDVALIDITY だけを保存する", () => {
    // 取り込みが終わるまで保存しないと、その間に開いたメールへの既読などの操作が
    // UIDVALIDITY 無しで受け付けられ、反映時に失敗する (Gmail の追加直後に発生)。
    expect(uidValidityUpdate(null, 5n)).toEqual({ uidValidity: 5n });
  });

  it("変わっていなければ何も保存しない", () => {
    expect(uidValidityUpdate(5n, 5n)).toBeNull();
  });

  it("変わった場合は、前の番号体系の同期状態も捨てる", () => {
    expect(uidValidityUpdate(5n, 6n)).toEqual({
      uidValidity: 6n,
      uidNext: null,
      highestModseq: null,
      lastSyncedAt: null,
    });
  });
});

describe("uidNextToStore", () => {
  it("サーバーが UIDNEXT を返せば、その値を保存する", () => {
    expect(uidNextToStore(42, [3, 7], 10n)).toBe(42n);
  });

  it("UIDNEXT を返さないサーバーでは、最大の UID の次を使う (例外にしない)", () => {
    // SELECT の応答の UIDNEXT は省略できる。以前は BigInt(undefined) で同期が失敗していた。
    expect(uidNextToStore(undefined, [3, 7, 5], null)).toBe(8n);
  });

  it("前回の値より小さくはしない", () => {
    // いちばん新しいメールが消されても、次に届くメールの UID は前回の値以上になる。
    expect(uidNextToStore(undefined, [3], 8n)).toBe(8n);
    expect(uidNextToStore(undefined, [9], 8n)).toBe(10n);
  });

  it("空のフォルダで前回の値も無ければ null", () => {
    expect(uidNextToStore(undefined, [], null)).toBeNull();
    expect(uidNextToStore(undefined, [], 8n)).toBe(8n);
  });
});
