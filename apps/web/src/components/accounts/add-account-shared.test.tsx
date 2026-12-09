// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import type { Account } from "@/lib/api";

const mocks = vi.hoisted(() => ({
  accounts: [] as Account[],
  added: [] as { parentId: string; body: unknown }[],
  oauth: [] as {
    provider: string;
    accountId: string | undefined;
    options: unknown;
  }[],
  /** addSharedMailbox が返すエラーコード。null なら足せる。 */
  addError: null as string | null,
}));

vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return {
    ...actual,
    listAccounts: async () => mocks.accounts,
    addSharedMailbox: async (parentId: string, body: { email: string }) => {
      mocks.added.push({ parentId, body });
      if (mocks.addError) {
        throw new actual.ApiError(409, mocks.addError, {
          error: mocks.addError,
        });
      }
      return { id: "shared-1", email: body.email } as unknown as Account;
    },
    startOAuthLogin: async (
      provider: string,
      accountId: string | undefined,
      options: unknown,
    ) => {
      mocks.oauth.push({ provider, accountId, options });
      return "#oauth";
    },
  };
});

const graph = (id: string, email: string, extra: Partial<Account> = {}) =>
  ({
    id,
    email,
    displayName: null,
    protocol: "graph",
    provider: "microsoft",
    mailEnabled: true,
    sharedParentId: null,
    ...extra,
  }) as unknown as Account;

describe("AddAccountDialog の共有メールボックス", () => {
  let container: HTMLDivElement;
  let root: Root;
  const created = vi.fn();

  const query = <T extends Element>(selector: string) =>
    document.body.querySelector<T>(selector);

  const button = (label: string) =>
    [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(label),
    );

  async function click(label: string) {
    const target = button(label);
    if (!target) throw new Error(`ボタンが見つかりません: ${label}`);
    await act(async () => {
      target.click();
    });
  }

  async function type(selector: string, value: string) {
    const input = query<HTMLInputElement>(selector);
    if (!input) throw new Error(`入力欄が見つかりません: ${selector}`);
    const setter = Object.getOwnPropertyDescriptor(
      HTMLInputElement.prototype,
      "value",
    )?.set;
    await act(async () => {
      setter?.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  async function submit() {
    const form = [...document.body.querySelectorAll("form")].find(
      (item) => !item.hidden,
    );
    await act(async () => {
      form?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
  }

  async function openShared(origin?: "calendar") {
    await act(async () => {
      root.render(
        <AddAccountDialog
          open
          onOpenChange={() => {}}
          onCreated={created}
          {...(origin ? { origin } : {})}
        />,
      );
    });
    if (origin === "calendar") return;
    await click("共有メールボックス");
  }

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.accounts = [];
    mocks.added.length = 0;
    mocks.oauth.length = 0;
    mocks.addError = null;
    created.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("Microsoft のアカウントが 1 つなら、その権限で足す", async () => {
    mocks.accounts = [
      graph("ms-1", "me@contoso.example"),
      // 共有メールボックスとメールを使わないアカウントは、親にしない。
      graph("shared-0", "old@contoso.example", { sharedParentId: "ms-1" }),
      graph("cal-only", "cal@contoso.example", { mailEnabled: false }),
    ];
    await openShared();
    expect(document.body.textContent).toContain("me@contoso.example");
    await type('input[type="email"]', "team@contoso.example");
    await submit();
    expect(mocks.added).toEqual([
      {
        parentId: "ms-1",
        body: { email: "team@contoso.example", sentTo: "shared" },
      },
    ]);
    expect(created).toHaveBeenCalledWith({
      kind: "account",
      account: expect.objectContaining({ id: "shared-1" }),
    });
  });

  it("共有の権限が無ければ、そのアカウントでログインし直して足す", async () => {
    mocks.accounts = [graph("ms-1", "me@contoso.example")];
    mocks.addError = "consent_required";
    await openShared();
    await type('input[type="email"]', "team@contoso.example");
    await submit();
    expect(button("Microsoft にログイン")).toBeDefined();
    await submit();
    expect(mocks.oauth).toEqual([
      {
        provider: "microsoft",
        accountId: "ms-1",
        options: {
          sharedMailbox: { email: "team@contoso.example", sentTo: "shared" },
        },
      },
    ]);
  });

  it("Microsoft のアカウントが無ければ、ログインして親と共有メールボックスをまとめて足す", async () => {
    mocks.accounts = [];
    await openShared();
    expect(document.body.textContent).toContain("まとめて追加します");
    await type('input[type="email"]', "team@contoso.example");
    await submit();
    expect(mocks.added).toEqual([]);
    expect(mocks.oauth).toEqual([
      {
        provider: "microsoft",
        accountId: undefined,
        options: {
          sharedMailbox: { email: "team@contoso.example", sentTo: "shared" },
        },
      },
    ]);
  });

  it("2 つ以上あれば、どのアカウントの権限で開くかを選ぶ欄を出す", async () => {
    mocks.accounts = [
      graph("ms-1", "me@contoso.example"),
      graph("ms-2", "me@fabrikam.example"),
    ];
    await openShared();
    expect(document.body.textContent).toContain("アクセス権のあるアカウント");
    await type('input[type="email"]', "team@contoso.example");
    await submit();
    // 既定は一覧の先頭。
    expect(mocks.added[0]?.parentId).toBe("ms-1");
  });

  it("カレンダーから開いたときは出さない", async () => {
    await openShared("calendar");
    expect(button("共有メールボックス")).toBeUndefined();
  });
});
