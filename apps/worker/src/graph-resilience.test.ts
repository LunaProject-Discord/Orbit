import { MicrosoftOAuthError } from "@orbit/core";
import { describe, expect, it } from "vitest";
import { GraphError } from "./graph-client.js";
import { ItemFailures, isTransientError } from "./graph-resilience.js";

describe("isTransientError", () => {
  it("Microsoft 側の障害・制限・通信の失敗は一時的とみなす", () => {
    expect(isTransientError(new GraphError(503, "", ""))).toBe(true);
    expect(isTransientError(new GraphError(500, "UnknownError", ""))).toBe(
      true,
    );
    expect(isTransientError(new GraphError(429, "", ""))).toBe(true);
    expect(isTransientError(new MicrosoftOAuthError("x", "", 503))).toBe(true);
    expect(isTransientError(new Error("fetch failed"))).toBe(true);
    expect(isTransientError(new DOMException("timeout", "TimeoutError"))).toBe(
      true,
    );
  });

  it("こちらの直すべき失敗は一時的とみなさない", () => {
    expect(isTransientError(new GraphError(403, "ErrorAccessDenied", ""))).toBe(
      false,
    );
    expect(isTransientError(new GraphError(400, "", ""))).toBe(false);
    expect(
      isTransientError(new MicrosoftOAuthError("invalid_grant", "", 400)),
    ).toBe(false);
    expect(
      isTransientError(new Error("受信トレイが見つかりませんでした。")),
    ).toBe(false);
  });
});

describe("ItemFailures", () => {
  it("3 回続けて失敗したメールを 30 分だけ後回しにする", () => {
    let now = 0;
    const failures = new ItemFailures(() => now);
    expect(failures.record("a")).toBe(false);
    expect(failures.record("a")).toBe(false);
    expect(failures.skipped()).toEqual([]);
    expect(failures.record("a")).toBe(true);
    expect(failures.skipped()).toEqual(["a"]);
    now = 30 * 60_000;
    expect(failures.skipped()).toEqual([]);
    // 時間をおいてもまた失敗したら、すぐに後回しへ戻す。
    expect(failures.record("a")).toBe(true);
    expect(failures.skipped()).toEqual(["a"]);
  });

  it("取得できたら失敗の数を忘れる", () => {
    const failures = new ItemFailures(() => 0);
    failures.record("a");
    failures.record("a");
    failures.clear("a");
    expect(failures.record("a")).toBe(false);
    expect(failures.skipped()).toEqual([]);
  });
});
