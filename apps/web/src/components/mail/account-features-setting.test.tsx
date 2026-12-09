// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountFeaturesSetting } from "@/components/mail/account-features-setting";
import type { Account } from "@/lib/api";

const mocks = vi.hoisted(() => ({
  patches: [] as { id: string; patch: unknown }[],
  /** true の間、カレンダーをオンにする変更を 409 consent_required で断る。 */
  consentRequired: true,
  oauth: [] as { provider: string; accountId?: string; options: unknown }[],
  icloudEnables: [] as string[],
  /** iCloud カレンダーをオンにするときに返すエラーコード (null なら成功)。 */
  icloudFailure: null as string | null,
}));

vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return {
    ...actual,
    updateAccountFeatures: async (
      id: string,
      patch: { calendarEnabled?: boolean; mailEnabled?: boolean },
    ) => {
      mocks.patches.push({ id, patch });
      if (mocks.consentRequired && patch.mailEnabled) {
        throw new actual.ApiError(409, "mail_consent_required", {
          error: "mail_consent_required",
        });
      }
      if (mocks.consentRequired && patch.calendarEnabled) {
        throw new actual.ApiError(409, "consent_required", {
          error: "consent_required",
        });
      }
      return { ...base, ...patch } as Account;
    },
    enableIcloudCalendar: async (id: string) => {
      mocks.icloudEnables.push(id);
      if (mocks.icloudFailure) {
        throw new actual.ApiError(422, mocks.icloudFailure, {
          error: mocks.icloudFailure,
        });
      }
      return {
        ...base,
        provider: "icloud",
        authType: "password",
        calendarConsent: "not_applicable",
        calendarEnabled: true,
        hasCalendarSource: true,
      } as Account;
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

const base = {
  id: "account-1",
  email: "me@gmail.com",
  provider: "gmail",
  authType: "oauth2",
  protocol: "imap",
  calendarEnabled: false,
  calendarError: null,
  calendarConsent: "required",
} as unknown as Account;

describe("AccountFeaturesSetting", () => {
  let container: HTMLDivElement;
  let root: Root;
  const updated = vi.fn();

  const calendarSwitch = () =>
    document.body.querySelector<HTMLElement>(
      '[role="switch"][aria-labelledby$="-calendar"]',
    );
  const button = (label: string) =>
    [...document.body.querySelectorAll("button")].find(
      (element) => element.textContent?.trim() === label,
    );

  async function render(account: Account) {
    await act(async () => {
      root.render(
        <AccountFeaturesSetting account={account} onUpdated={updated} />,
      );
    });
  }

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.patches.length = 0;
    mocks.oauth.length = 0;
    mocks.consentRequired = true;
    mocks.icloudEnables.length = 0;
    mocks.icloudFailure = null;
    updated.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("権限が無ければ、確かめてからカレンダーの権限を足すログインへ進む", async () => {
    await render(base);
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(mocks.patches).toEqual([
      { id: "account-1", patch: { calendarEnabled: true } },
    ]);
    // 断られたら、画面の表示を元に戻す。
    expect(updated).toHaveBeenLastCalledWith(base);
    expect(document.body.textContent).toContain(
      "カレンダーの権限を追加するため、もう一度ログインします。",
    );
    await act(async () => {
      button("ログインする")?.click();
    });
    expect(mocks.oauth).toEqual([
      {
        provider: "google",
        accountId: "account-1",
        options: {
          calendar: true,
          returnTo: "/settings/common/accounts/account-1",
        },
      },
    ]);
  });

  it("権限があれば、そのままオンにする", async () => {
    mocks.consentRequired = false;
    await render({ ...base, calendarConsent: "granted" });
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(mocks.oauth).toEqual([]);
    expect(updated).toHaveBeenLastCalledWith(
      expect.objectContaining({ calendarEnabled: true }),
    );
  });

  it("カレンダーの仕組みが無いアカウントでは、切り替えを止めて理由を出す", async () => {
    await render({
      ...base,
      provider: "generic",
      authType: "password",
      calendarConsent: "not_applicable",
    });
    expect(calendarSwitch()?.hasAttribute("data-disabled")).toBe(true);
    expect(document.body.textContent).toContain(
      "Orbit から使えるカレンダーがありません",
    );
  });

  const icloud = {
    ...base,
    email: "me@icloud.com",
    provider: "icloud",
    authType: "password",
    calendarConsent: "not_applicable",
    hasCalendarSource: false,
  } as unknown as Account;

  it("iCloud のメールのアカウントは、CalDAV に入れるかを確かめてからオンにする", async () => {
    await render(icloud);
    expect(calendarSwitch()?.hasAttribute("data-disabled")).toBe(false);
    expect(document.body.textContent).toContain("iCloud カレンダーの予定");
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(mocks.icloudEnables).toEqual(["account-1"]);
    expect(mocks.patches).toEqual([]);
    expect(updated).toHaveBeenLastCalledWith(
      expect.objectContaining({
        calendarEnabled: true,
        hasCalendarSource: true,
      }),
    );
  });

  it("iCloud カレンダーにログインできなければ、元に戻して Apple ID での追加を案内する", async () => {
    mocks.icloudFailure = "auth_failed";
    await render(icloud);
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(updated).toHaveBeenLastCalledWith(icloud);
    expect(document.body.textContent).toContain(
      "iCloud カレンダーにログインできませんでした",
    );
  });

  it("一度オンにした iCloud のアカウントは、確かめずに切り替える", async () => {
    mocks.consentRequired = false;
    await render({ ...icloud, hasCalendarSource: true });
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(mocks.icloudEnables).toEqual([]);
    expect(mocks.patches).toEqual([
      { id: "account-1", patch: { calendarEnabled: true } },
    ]);
  });

  it("CalDAV の出どころがあれば、オフになっていてもオンに戻せる", async () => {
    mocks.consentRequired = false;
    await render({
      ...base,
      provider: "generic",
      authType: "password",
      calendarConsent: "not_applicable",
      hasCalendarSource: true,
    });
    expect(calendarSwitch()?.hasAttribute("data-disabled")).toBe(false);
    expect(document.body.textContent).not.toContain(
      "Orbit から使えるカレンダーがありません",
    );
    await act(async () => {
      calendarSwitch()?.click();
    });
    expect(updated).toHaveBeenLastCalledWith(
      expect.objectContaining({ calendarEnabled: true }),
    );
  });

  it("古いサーバー (hasCalendarSource なし) では、カレンダーを使っているかで推し量る", async () => {
    await render({
      ...base,
      provider: "generic",
      authType: "password",
      calendarConsent: "not_applicable",
      calendarEnabled: true,
    });
    expect(calendarSwitch()?.hasAttribute("data-disabled")).toBe(false);
  });

  it("同期に失敗していれば、その理由を出す", async () => {
    await render({
      ...base,
      calendarEnabled: true,
      calendarConsent: "granted",
      calendarError: "トークンが無効です",
    });
    expect(document.body.textContent).toContain(
      "カレンダーを同期できません: トークンが無効です",
    );
  });

  const mailSwitch = () =>
    document.body.querySelector<HTMLElement>(
      '[role="switch"][aria-labelledby$="-mail"]',
    );

  it("メールをオフにできる。カレンダーがオフなら、メールはオフにできない", async () => {
    mocks.consentRequired = false;
    const gmail = {
      ...base,
      imapHost: "imap.gmail.com",
      mailEnabled: true,
      calendarEnabled: true,
      calendarConsent: "granted",
    } as unknown as Account;
    await render(gmail);
    expect(mailSwitch()?.hasAttribute("data-disabled")).toBe(false);
    await act(async () => {
      mailSwitch()?.click();
    });
    expect(mocks.patches).toEqual([
      { id: "account-1", patch: { mailEnabled: false } },
    ]);
    await render({ ...gmail, calendarEnabled: false });
    expect(mailSwitch()?.hasAttribute("data-disabled")).toBe(true);
    expect(document.body.textContent).toContain("両方をオフにはできません");
  });

  it("メールの接続先が無いアカウントでは、メールを押せない", async () => {
    await render({
      ...base,
      provider: "generic",
      authType: "password",
      imapHost: null,
      mailEnabled: false,
      calendarEnabled: true,
      calendarConsent: "not_applicable",
      hasCalendarSource: true,
    } as unknown as Account);
    expect(mailSwitch()?.hasAttribute("data-disabled")).toBe(true);
    expect(document.body.textContent).toContain("メールの接続先がありません");
    // メールが使えないので、カレンダーもオフにできない。
    expect(calendarSwitch()?.hasAttribute("data-disabled")).toBe(true);
  });

  it("カレンダーだけで追加した Google のアカウントでメールをオンにすると、メールの権限を足すログインへ進む", async () => {
    await render({
      ...base,
      imapHost: "imap.gmail.com",
      mailEnabled: false,
      mailConsent: "required",
      calendarEnabled: true,
      calendarConsent: "granted",
    } as unknown as Account);
    expect(document.body.textContent).toContain(
      "メールの権限を追加するため、Google にもう一度ログインします",
    );
    await act(async () => {
      mailSwitch()?.click();
    });
    await act(async () => {
      button("ログインする")?.click();
    });
    expect(mocks.oauth).toEqual([
      {
        provider: "google",
        accountId: "account-1",
        options: {
          mail: true,
          returnTo: "/settings/common/accounts/account-1",
        },
      },
    ]);
  });

  it("古いサーバー (項目なし) では出さない", async () => {
    await render({ ...base, calendarConsent: undefined });
    expect(calendarSwitch()).toBeNull();
  });
});
