// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SenderIconBatchResult } from "./api";
import type { StoredIcon } from "./sender-icon-store";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const clean = { verified: false, warnings: [], claimed: null };

type BatchItem = { address: string; sources: string[]; known?: string };

/** 差出人のアイコンの取得を差し替えて、sender-icon を読み直す。 */
async function setup({
  batch,
  stored = [],
}: {
  batch: (items: BatchItem[]) => Promise<SenderIconBatchResult[]>;
  stored?: StoredIcon[];
}) {
  vi.resetModules();
  const batches: BatchItem[][] = [];
  const singles: string[] = [];
  const saved: StoredIcon[] = [];
  vi.doMock("@/lib/api", async (original) => ({
    ...(await original<typeof import("@/lib/api")>()),
    fetchSenderIconsBatch: vi.fn(async (items: BatchItem[]) => {
      batches.push(items);
      return batch(items);
    }),
    fetchSenderIcon: vi.fn(async (address: string) => {
      singles.push(address);
      return {
        blob: new Blob(["x"], { type: "image/png" }),
        source: "favicon",
        hash: "one",
      };
    }),
  }));
  vi.doMock("@/lib/sender-icon-store", () => ({
    loadStoredIcons: async () => stored,
    saveStoredIcon: async (icon: StoredIcon) => {
      saved.push(icon);
    },
    clearStoredIcons: async () => {},
  }));
  const { useSenderIcon } = await import("./sender-icon");
  function Icon({ address }: { address: string }) {
    const icon = useSenderIcon(address, clean, true);
    return <i>{icon ? icon.source : "-"}</i>;
  }
  const container = document.createElement("div");
  const root = createRoot(container);
  const render = async (addresses: string[]) => {
    await act(async () => {
      root.render(
        <>
          {addresses.map((address) => (
            <Icon key={address} address={address} />
          ))}
        </>,
      );
    });
    for (let i = 0; i < 5; i++) {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    }
  };
  return { batches, singles, saved, container, root, render };
}

let unmount: (() => void) | null = null;
beforeEach(() => {
  unmount = null;
});
afterEach(() => {
  if (unmount) act(() => unmount?.());
  vi.doUnmock("@/lib/api");
  vi.doUnmock("@/lib/sender-icon-store");
});

describe("差出人のアイコンをまとめて取得する", () => {
  it("同時に表示した行の分を 1 回で問い合わせ、サーバーが覚えていたものは 1 件ずつ取りに行かない", async () => {
    const t = await setup({
      batch: async (items) =>
        items.map((_item, index): SenderIconBatchResult => {
          if (index === 0) {
            return {
              status: "found",
              hash: "a",
              source: "favicon",
              contentType: "image/png",
              data: btoa("png"),
            };
          }
          if (index === 1) return { status: "none", hash: "none" };
          return { status: "unknown" };
        }),
    });
    unmount = () => t.root.unmount();
    await t.render(["a@a.example", "b@b.example", "c@c.example"]);
    expect(t.batches).toHaveLength(1);
    expect(t.batches[0]?.map((item) => item.address)).toEqual([
      "a@a.example",
      "b@b.example",
      "c@c.example",
    ]);
    // 覚えていなかったものだけを 1 件ずつ取りに行く。
    expect(t.singles).toEqual(["c@c.example"]);
    expect(t.container.textContent).toBe("favicon-favicon");
    // 見つからなかったことも含めて、端末に控える。
    expect(t.saved.map((icon) => [icon.key.split("|")[0], icon.hash])).toEqual(
      expect.arrayContaining([
        ["a@a.example", "a"],
        ["b@b.example", "none"],
        ["c@c.example", "one"],
      ]),
    );
  });

  it("端末の控えをすぐ出し、サーバーには控えの hash を送って確かめる", async () => {
    const t = await setup({
      stored: [
        {
          key: "a@a.example|favicon",
          source: "favicon",
          contentType: "image/png",
          bytes: new TextEncoder().encode("png").buffer,
          hash: "a",
          savedAt: 1,
        },
      ],
      batch: async (items) =>
        items.map(() => ({ status: "same", hash: "a" }) as const),
    });
    unmount = () => t.root.unmount();
    await t.render(["a@a.example"]);
    expect(t.container.textContent).toBe("favicon");
    expect(t.batches).toEqual([
      [{ address: "a@a.example", sources: ["favicon"], known: "a" }],
    ]);
    expect(t.singles).toEqual([]);
  });

  it("まとめて探す受け口が無いサーバーでは、1 件ずつ取りに行く", async () => {
    const t = await setup({
      batch: async () => {
        // sender-icon が読み込んだものと同じ (読み直したあとの) クラスで投げる。
        const { SenderIconBatchUnsupported } = await import("@/lib/api");
        throw new SenderIconBatchUnsupported();
      },
    });
    unmount = () => t.root.unmount();
    await t.render(["a@a.example"]);
    expect(t.singles).toEqual(["a@a.example"]);
    expect(t.container.textContent).toBe("favicon");
    // 以後はまとめて問い合わせない。
    await t.render(["a@a.example", "b@b.example"]);
    expect(t.batches).toHaveLength(1);
    expect(t.singles).toEqual(["a@a.example", "b@b.example"]);
  });
});
