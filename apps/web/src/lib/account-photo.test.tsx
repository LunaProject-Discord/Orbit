// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMark } from "@/lib/account-icons";
import { showsAccountPhoto } from "@/lib/account-photo";

const mocks = vi.hoisted(() => ({
  requests: [] as { id: string; hash: string }[],
  /** null なら写真が無い (404)。 */
  blob: new Blob(["photo"], { type: "image/png" }) as Blob | null,
}));

vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return {
    ...actual,
    fetchAccountPhoto: async (id: string, hash: string) => {
      mocks.requests.push({ id, hash });
      return mocks.blob;
    },
  };
});

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const accounts = [{ id: "a", color: null, createdAt: "2026-01-01T00:00:00Z" }];

describe("showsAccountPhoto", () => {
  it("アイコンを選んでおらず、写真を使う設定で、写真があるときだけ", () => {
    expect(
      showsAccountPhoto({ icon: null, photoIcon: true, photoHash: "h" }),
    ).toBe(true);
    // 古いサーバー (photoIcon が無い) でも、写真があれば出す。
    expect(showsAccountPhoto({ icon: null, photoHash: "h" })).toBe(true);
    expect(
      showsAccountPhoto({ icon: "house", photoIcon: true, photoHash: "h" }),
    ).toBe(false);
    expect(
      showsAccountPhoto({ icon: null, photoIcon: false, photoHash: "h" }),
    ).toBe(false);
    expect(
      showsAccountPhoto({ icon: null, photoIcon: true, photoHash: null }),
    ).toBe(false);
    expect(showsAccountPhoto({ icon: null })).toBe(false);
  });
});

describe("AccountMark の写真", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    mocks.requests.length = 0;
    URL.createObjectURL = vi.fn(() => "blob:photo");
    URL.revokeObjectURL = vi.fn();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  async function render(account: Parameters<typeof AccountMark>[0]["account"]) {
    await act(async () => {
      root.render(<AccountMark accounts={accounts} account={account} />);
    });
    // 写真の取得を待つ。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  it("写真を取って出し、同じ写真は 2 度取らない", async () => {
    await render({ id: "a", icon: null, photoIcon: true, photoHash: "h1" });
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "blob:photo",
    );
    await render({ id: "a", icon: null, photoIcon: true, photoHash: "h1" });
    expect(mocks.requests).toEqual([{ id: "a", hash: "h1" }]);
  });

  it("アイコンを選んでいれば、写真は取らずにアイコンを出す", async () => {
    await render({ id: "b", icon: "🏠", photoIcon: true, photoHash: "h1" });
    expect(container.querySelector("img")).toBeNull();
    expect(container.textContent).toContain("🏠");
    expect(mocks.requests).toEqual([]);
  });

  it("写真が無ければ色の点に戻る", async () => {
    mocks.blob = null;
    await render({ id: "c", icon: null, photoIcon: true, photoHash: "h2" });
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector(".rounded-full")).not.toBeNull();
    mocks.blob = new Blob(["photo"], { type: "image/png" });
  });
});
