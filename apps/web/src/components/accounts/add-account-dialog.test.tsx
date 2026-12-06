// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddAccountDialog } from "@/components/accounts/add-account-dialog";
import type {
  Account,
  CreateAccountInput,
  DiscoveredSettings,
} from "@/lib/api";

const mocks = vi.hoisted(() => ({
  calls: [] as CreateAccountInput[],
  /** true の間、許可の無い接続は「古い TLS のサーバー」として断る。 */
  legacyServer: true,
  /** true の間、送信サーバーを確かめる追加 (smtp が null でない) を「接続できない」で断る。 */
  smtpFailure: false,
  /** 自動で見つかる設定。null なら見つからない。 */
  discovered: null as DiscoveredSettings | null,
  /** 自動で見つかる CalDAV のサーバー。null なら見つからない。 */
  discoveredCaldav: null as { url: string; host: string } | null,
  discoverCalls: [] as string[],
  oauth: [] as { provider: string; options: unknown }[],
  caldav: [] as unknown[],
}));

vi.mock("@/lib/calendar/api", () => ({
  createCaldavAccount: async (input: unknown) => {
    mocks.caldav.push(input);
    return { accountId: "caldav-1", merged: false };
  },
}));

vi.mock("@/lib/api", async (original) => {
  const actual = await original<typeof import("@/lib/api")>();
  return {
    ...actual,
    startOAuthLogin: async (
      provider: string,
      _accountId: string | undefined,
      options: unknown,
    ) => {
      mocks.oauth.push({ provider, options });
      return "#oauth";
    },
    discoverAccount: async (email: string) => {
      mocks.discoverCalls.push(email);
      return { settings: mocks.discovered, caldav: mocks.discoveredCaldav };
    },
    createAccount: async (input: CreateAccountInput) => {
      mocks.calls.push(input);
      if (mocks.legacyServer && !input.allowLegacyTls) {
        throw new actual.ApiError(422, "legacy_tls_required", {
          error: "legacy_tls_required",
        });
      }
      if (mocks.smtpFailure && input.smtp !== null) {
        throw new actual.ApiError(422, "smtp_connection_failed", {
          error: "smtp_connection_failed",
          detail: "timeout",
        });
      }
      return {
        id: "account-1",
        email: input.email,
        calendarEnabled: input.caldavUrl !== undefined,
      } as unknown as Account;
    },
  };
});

// CalDAV が見つかるのは、それを確かめるテストだけ。
beforeEach(() => {
  mocks.discoveredCaldav = null;
});

describe("AddAccountDialog の古い TLS のサーバー", () => {
  let container: HTMLDivElement;
  let root: Root;
  const created = vi.fn();

  const query = <T extends Element>(selector: string) =>
    document.body.querySelector<T>(selector);
  const legacySwitch = () =>
    query<HTMLElement>('[role="switch"][aria-labelledby$="-legacy-tls"]');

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
    await act(async () => {
      query<HTMLFormElement>("form")?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
  }

  beforeEach(async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.calls.length = 0;
    mocks.legacyServer = true;
    mocks.smtpFailure = false;
    mocks.discovered = null;
    mocks.discoverCalls.length = 0;
    created.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <AddAccountDialog open onOpenChange={() => {}} onCreated={created} />,
      );
    });
    await type('input[type="email"]', "me@example.test");
    await submit();
    await type('input[type="password"]', "secret");
    // 設定が見つからないので、推し量った値の入った入力欄になる。
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("見つからなければ、ドメインから推し量った値で入力欄を出す", async () => {
    expect(mocks.discoverCalls).toEqual(["me@example.test"]);
    expect(
      query<HTMLInputElement>('input[placeholder="imap.example.com"]')?.value,
    ).toBe("imap.example.test");
    expect(
      query<HTMLInputElement>('input[placeholder="smtp.example.com"]')?.value,
    ).toBe("smtp.example.test");
    expect(document.body.textContent).toContain(
      "自動では見つけられませんでした",
    );
  });

  it("はじめは許可のスイッチを出さず、許可も送らない", async () => {
    expect(legacySwitch()).toBeNull();
    mocks.legacyServer = false;
    await submit();
    expect(mocks.calls).toHaveLength(1);
    expect(mocks.calls[0]).not.toHaveProperty("allowLegacyTls");
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("古い TLS のサーバーだと分かったら、許可してから追加できる", async () => {
    await submit();
    expect(created).not.toHaveBeenCalled();
    expect(query('[role="alert"]')?.textContent).toContain("古い方式の TLS");
    const toggle = legacySwitch();
    expect(toggle).not.toBeNull();
    expect(toggle?.getAttribute("aria-checked")).toBe("false");

    // 許可しないまま送り直しても、許可は送らない。
    await submit();
    expect(mocks.calls[1]).not.toHaveProperty("allowLegacyTls");

    await act(async () => {
      legacySwitch()?.click();
    });
    await submit();
    expect(mocks.calls[2]).toMatchObject({
      allowLegacyTls: true,
      imap: { host: "imap.example.test" },
    });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("受信専用にすると、送信の欄を隠して smtp: null で追加する", async () => {
    mocks.legacyServer = false;
    const toggle = receiveOnlySwitch();
    expect(toggle?.getAttribute("aria-checked")).toBe("false");
    await act(async () => {
      toggle?.click();
    });
    expect(receiveOnlySwitch()?.getAttribute("aria-checked")).toBe("true");
    expect(query('input[placeholder="smtp.example.com"]')).toBeNull();
    expect(document.body.textContent).toContain(
      "このアカウントからは送信できません",
    );
    await submit();
    expect(mocks.calls).toHaveLength(1);
    expect(mocks.calls[0]).toMatchObject({
      provider: "generic",
      imap: { host: "imap.example.test" },
      smtp: null,
    });
    expect(created).toHaveBeenCalledTimes(1);
  });
});

/** 「受信専用にする」のスイッチ。 */
function receiveOnlySwitch(): HTMLElement | null {
  const label = [...document.body.querySelectorAll("p")].find((item) =>
    item.textContent?.startsWith("受信専用にする"),
  );
  if (!label?.id) return null;
  return document.body.querySelector<HTMLElement>(
    `[role="switch"][aria-labelledby="${label.id}"]`,
  );
}

describe("AddAccountDialog の設定の自動検出", () => {
  let container: HTMLDivElement;
  let root: Root;
  const created = vi.fn();

  const button = (text: string) =>
    [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(text),
    );

  async function type(selector: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(selector);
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
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
  }

  beforeEach(async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.calls.length = 0;
    mocks.legacyServer = false;
    mocks.smtpFailure = false;
    mocks.discoverCalls.length = 0;
    mocks.discoveredCaldav = null;
    mocks.caldav.length = 0;
    mocks.discovered = {
      source: "autoconfig",
      provider: "generic",
      incomingProtocol: "imap",
      imap: {
        host: "imap.shin.example",
        port: 993,
        security: "ssl",
        username: "comugi@work.example",
        auth: "password",
      },
      smtp: {
        host: "smtp.shin.example",
        port: 587,
        security: "starttls",
        username: "comugi@work.example",
        auth: "password",
      },
    };
    created.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <AddAccountDialog open onOpenChange={() => {}} onCreated={created} />,
      );
    });
    await type('input[type="email"]', "comugi@work.example");
    await submit();
    await type('input[type="password"]', "secret");
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("見つかった設定を一覧で見せ、そのまま追加できる", async () => {
    const text = document.body.textContent ?? "";
    expect(text).toContain("アカウント設定が自動的に見つかりました");
    expect(text).toContain("imap.shin.example");
    expect(text).toContain("SSL/TLS");
    expect(text).toContain("STARTTLS");
    expect(text).toContain("通常のパスワード認証");
    // 一覧の段階では入力欄を出さない。
    expect(
      document.body.querySelector('input[placeholder="imap.example.com"]'),
    ).toBeNull();

    await submit();
    expect(mocks.calls).toEqual([
      {
        email: "comugi@work.example",
        provider: "generic",
        imap: { host: "imap.shin.example", port: 993, secure: true },
        smtp: { host: "smtp.shin.example", port: 587, secure: false },
        username: "comugi@work.example",
        password: "secret",
      },
    ]);
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("「設定を編集」で見つかった値を手直しできる", async () => {
    await act(async () => {
      button("設定を編集")?.click();
    });
    const host = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="smtp.example.com"]',
    );
    expect(host?.value).toBe("smtp.shin.example");
    await type('input[placeholder="smtp.example.com"]', "mail.shin.example");
    await submit();
    expect(mocks.calls[0]?.smtp).toEqual({
      host: "mail.shin.example",
      port: 587,
      secure: false,
    });
  });

  it("送信サーバーにつながらなければ、案内を出して受信専用で追加できる", async () => {
    // 一覧の段階では、はじめは「受信専用にする」を出さない。
    expect(receiveOnlySwitch()).toBeNull();
    mocks.smtpFailure = true;
    await submit();
    expect(created).not.toHaveBeenCalled();
    const alert = document.body.querySelector('[role="alert"]')?.textContent;
    expect(alert).toContain("送信 (SMTP) サーバーに接続できませんでした");
    expect(alert).toContain("「受信専用にする」をオンにすると");

    // 一覧の段階のまま、スイッチを入れて追加し直せる。
    await act(async () => {
      receiveOnlySwitch()?.click();
    });
    expect(document.body.textContent).toContain("受信専用");
    await submit();
    expect(mocks.calls).toHaveLength(2);
    expect(mocks.calls[1]).toMatchObject({
      imap: { host: "imap.shin.example", port: 993, secure: true },
      smtp: null,
    });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("戻って同じアドレスで進んでも、探し直さず手直しを残す", async () => {
    await act(async () => {
      button("設定を編集")?.click();
    });
    await type('input[placeholder="imap.example.com"]', "imap2.shin.example");
    await act(async () => {
      button("戻る")?.click();
    });
    await submit();
    expect(mocks.discoverCalls).toHaveLength(1);
    await act(async () => {
      button("設定を編集")?.click();
    });
    expect(
      document.body.querySelector<HTMLInputElement>(
        'input[placeholder="imap.example.com"]',
      )?.value,
    ).toBe("imap2.shin.example");
  });

  /** CalDAV が見つかるドメインのアドレスで、もう一度探し直す。 */
  async function rediscoverWithCaldav() {
    mocks.discoveredCaldav = {
      url: "https://dav.shin.example/",
      host: "dav.shin.example",
    };
    await act(async () => {
      button("戻る")?.click();
    });
    await type('input[type="email"]', "comugi2@work.example");
    await submit();
    await type('input[type="password"]', "secret");
  }

  const featureSwitch = (label: string) =>
    [...document.body.querySelectorAll<HTMLElement>('[role="switch"]')].find(
      (element) =>
        document
          .getElementById(element.getAttribute("aria-labelledby") ?? "")
          ?.textContent?.includes(label),
    );

  it("CalDAV が見つからなければ、使うもののスイッチを出さない", () => {
    expect(featureSwitch("カレンダー")).toBeUndefined();
  });

  it("CalDAV が見つかれば、カレンダーもオンにして caldavUrl を送る", async () => {
    await rediscoverWithCaldav();
    expect(document.body.textContent).toContain(
      "CalDAV (dav.shin.example) が見つかりました",
    );
    expect(featureSwitch("カレンダー")?.getAttribute("aria-checked")).toBe(
      "true",
    );
    await submit();
    expect(mocks.calls.at(-1)).toMatchObject({
      email: "comugi2@work.example",
      provider: "generic",
      caldavUrl: "https://dav.shin.example/",
    });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("カレンダーをオフにすると caldavUrl を送らない", async () => {
    await rediscoverWithCaldav();
    await act(async () => {
      featureSwitch("カレンダー")?.click();
    });
    await submit();
    expect(mocks.calls.at(-1)).not.toHaveProperty("caldavUrl");
  });

  it("メールをオフにすると、見つかった CalDAV のカレンダーだけで追加する", async () => {
    await rediscoverWithCaldav();
    await act(async () => {
      featureSwitch("メール")?.click();
    });
    // メールのサーバーの一覧は隠す。
    expect(document.body.textContent).not.toContain("imap.shin.example");
    await submit();
    expect(mocks.calls).toEqual([]);
    expect(mocks.caldav).toEqual([
      {
        provider: "generic",
        url: "https://dav.shin.example/",
        username: "comugi@work.example",
        password: "secret",
        email: "comugi2@work.example",
      },
    ]);
    expect(created).toHaveBeenCalledWith({
      kind: "caldav",
      accountId: "caldav-1",
      merged: false,
    });
  });
});

describe("AddAccountDialog の Google / Microsoft への振り分け", () => {
  let container: HTMLDivElement;
  let root: Root;

  const button = (text: string) =>
    [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(text),
    );

  async function type(selector: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(selector);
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

  beforeEach(async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.calls.length = 0;
    mocks.oauth.length = 0;
    mocks.legacyServer = false;
    mocks.discovered = {
      source: "mx",
      provider: "gmail",
      incomingProtocol: "imap",
      imap: {
        host: "imap.gmail.com",
        port: 993,
        security: "ssl",
        username: "me@corp.example",
        auth: "oauth2",
      },
      smtp: {
        host: "smtp.gmail.com",
        port: 465,
        security: "ssl",
        username: "me@corp.example",
        auth: "oauth2",
      },
    };
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => {
      root.render(
        <AddAccountDialog open onOpenChange={() => {}} onCreated={() => {}} />,
      );
    });
    await type('input[placeholder="仕事、個人 など"]', "会社");
    await type('input[type="email"]', "me@corp.example");
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("Gmail と分かったら、パスワードを聞かずに Google のログインへ進める", async () => {
    expect(document.body.querySelector('input[type="password"]')).toBeNull();
    await act(async () => {
      button("Google でログイン")?.click();
    });
    expect(mocks.oauth).toEqual([
      {
        provider: "google",
        options: {
          email: "me@corp.example",
          displayName: "会社",
          calendar: true,
        },
      },
    ]);
  });

  it("メールをオフにすると、カレンダーだけの権限でログインする", async () => {
    const switches = [
      ...document.body.querySelectorAll<HTMLElement>('[role="switch"]'),
    ];
    expect(switches).toHaveLength(2);
    await act(async () => {
      switches[0]?.click();
    });
    await act(async () => {
      button("Google でログイン")?.click();
    });
    expect(mocks.oauth.at(-1)).toEqual({
      provider: "google",
      options: {
        email: "me@corp.example",
        displayName: "会社",
        calendar: true,
        mail: false,
      },
    });
  });

  it("アプリ パスワードで追加することもできる", async () => {
    await act(async () => {
      button("アプリ パスワードで追加する")?.click();
    });
    await type('input[type="password"]', "abcd efgh ijkl mnop");
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(mocks.calls[0]).toMatchObject({
      email: "me@corp.example",
      displayName: "会社",
      imap: { host: "imap.gmail.com", port: 993, secure: true },
      password: "abcdefghijklmnop",
    });
  });
});

describe("AddAccountDialog の POP3 での受信", () => {
  let container: HTMLDivElement;
  let root: Root;
  const created = vi.fn();

  const query = <T extends Element>(selector: string) =>
    document.body.querySelector<T>(selector);
  const button = (text: string) =>
    [...document.body.querySelectorAll("button")].find((item) =>
      item.textContent?.includes(text),
    );
  const radio = (text: string) =>
    [...document.body.querySelectorAll('[role="radio"]')].find(
      (item) => item.textContent === text,
    );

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
    await act(async () => {
      query<HTMLFormElement>("form")?.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
  }

  /** メールアドレスとパスワードを入れて、サーバーの設定の段階まで進む。 */
  async function start(email: string) {
    await act(async () => {
      root.render(
        <AddAccountDialog open onOpenChange={() => {}} onCreated={created} />,
      );
    });
    await type('input[type="email"]', email);
    await submit();
    await type('input[type="password"]', "secret");
  }

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.calls.length = 0;
    mocks.legacyServer = false;
    mocks.discovered = null;
    mocks.discoverCalls.length = 0;
    created.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("POP3 を選ぶと、POP3 の決まった値に変わり、受信方式と POP3 の設定を送る", async () => {
    await start("me@example.test");
    expect(radio("IMAP")?.getAttribute("aria-checked")).toBe("true");
    // IMAP のときは POP3 の設定を出さない。
    expect(document.body.textContent).not.toContain(
      "受信したメールをサーバーに残す",
    );

    await act(async () => {
      (radio("POP3") as HTMLElement).click();
    });
    expect(radio("POP3")?.getAttribute("aria-checked")).toBe("true");
    const text = document.body.textContent ?? "";
    expect(text).toContain("受信 (POP3)");
    expect(text).toContain("受信したメールをサーバーに残す");
    expect(text).toContain("サーバーから削除するまでの日数");
    expect(text).toContain("IMAP をおすすめします");
    // 推し量ったホスト名と決まったポート番号のままなので、POP3 の値にする。
    expect(
      query<HTMLInputElement>('input[placeholder="pop.example.com"]')?.value,
    ).toBe("pop.example.test");
    expect(query<HTMLInputElement>('input[inputmode="numeric"]')?.value).toBe(
      "995",
    );

    await submit();
    expect(mocks.calls[0]).toMatchObject({
      provider: "generic",
      incomingProtocol: "pop3",
      pop: { leaveOnServer: true, deleteAfterDays: null },
      imap: { host: "pop.example.test", port: 995, secure: true },
    });
    expect(created).toHaveBeenCalledTimes(1);
  });

  it("サーバーに残さない設定も送れ、IMAP に戻すと POP3 の設定は送らない", async () => {
    // 追加できると画面が閉じるので、古い TLS のサーバーとして断らせて、同じ画面で送り直す。
    mocks.legacyServer = true;
    await start("me@example.test");
    await act(async () => {
      (radio("POP3") as HTMLElement).click();
    });
    await act(async () => {
      query<HTMLElement>('[role="switch"]')?.click();
    });
    // サーバーに残さないときは、日数を選ばせない。
    expect(document.body.textContent).not.toContain(
      "サーバーから削除するまでの日数",
    );
    await submit();
    expect(mocks.calls[0]).toMatchObject({
      incomingProtocol: "pop3",
      pop: { leaveOnServer: false },
    });

    await act(async () => {
      (radio("IMAP") as HTMLElement).click();
    });
    expect(
      query<HTMLInputElement>('input[placeholder="imap.example.com"]')?.value,
    ).toBe("imap.example.test");
    await submit();
    expect(mocks.calls[1]).not.toHaveProperty("incomingProtocol");
    expect(mocks.calls[1]).not.toHaveProperty("pop");
    expect(mocks.calls[1]?.imap).toEqual({
      host: "imap.example.test",
      port: 993,
      secure: true,
    });
  });

  it("POP3 の設定が見つかったら、POP3 を選んだ状態にする", async () => {
    mocks.discovered = {
      source: "ispdb",
      provider: "generic",
      incomingProtocol: "pop3",
      imap: {
        host: "mail.spmode.ne.jp",
        port: 995,
        security: "ssl",
        username: "comugi",
        auth: "password",
      },
      smtp: {
        host: "mail.spmode.ne.jp",
        port: 465,
        security: "ssl",
        username: "comugi",
        auth: "password",
      },
    };
    await start("comugi@docomo.ne.jp");
    const text = document.body.textContent ?? "";
    expect(text).toContain("POP3");
    expect(text).toContain("POP3 で受信します");
    expect(text).toContain("受信したメールをサーバーに残す");

    await act(async () => {
      button("設定を編集")?.click();
    });
    expect(radio("POP3")?.getAttribute("aria-checked")).toBe("true");
    expect(
      query<HTMLInputElement>('input[placeholder="pop.example.com"]')?.value,
    ).toBe("mail.spmode.ne.jp");

    await submit();
    expect(mocks.calls).toEqual([
      {
        email: "comugi@docomo.ne.jp",
        provider: "generic",
        incomingProtocol: "pop3",
        pop: { leaveOnServer: true, deleteAfterDays: null },
        imap: { host: "mail.spmode.ne.jp", port: 995, secure: true },
        smtp: { host: "mail.spmode.ne.jp", port: 465, secure: true },
        username: "comugi",
        password: "secret",
      },
    ]);
  });
});

describe("AddAccountDialog のサービスのボタン", () => {
  let container: HTMLDivElement;
  let root: Root;
  const created = vi.fn();

  const button = (text: string) =>
    [...document.body.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === text,
    );

  async function type(selector: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(selector);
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

  async function render(origin: "mail" | "calendar" | "settings") {
    await act(async () => {
      root.render(
        <AddAccountDialog
          open
          onOpenChange={() => {}}
          onCreated={created}
          origin={origin}
        />,
      );
    });
  }

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    mocks.calls.length = 0;
    mocks.legacyServer = false;
    mocks.smtpFailure = false;
    mocks.oauth.length = 0;
    mocks.caldav.length = 0;
    created.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("Mail から開いたときは CalDAV サーバーを出さず、Calendar から開いたときは出す", async () => {
    await render("mail");
    expect(button("Google")).toBeDefined();
    expect(button("Microsoft")).toBeDefined();
    expect(button("iCloud")).toBeDefined();
    expect(button("CalDAV サーバー")).toBeUndefined();
    await render("calendar");
    expect(button("CalDAV サーバー")).toBeDefined();
  });

  it("Calendar から Google を選ぶと、アドレスなしでログインへ進み、カレンダーへ戻る", async () => {
    await render("calendar");
    await act(async () => {
      button("Google")?.click();
    });
    expect(mocks.oauth).toEqual([
      {
        provider: "google",
        options: { calendar: true, returnTo: "/calendar" },
      },
    ]);
  });

  it("iCloud を選ぶと、アドレスを入れてアプリ用パスワードで追加できる", async () => {
    await render("mail");
    await act(async () => {
      button("iCloud")?.click();
    });
    await type('input[type="email"]', "me@icloud.com");
    await type('input[type="password"]', "abcd-efgh-ijkl-mnop");
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(mocks.calls).toEqual([
      {
        email: "me@icloud.com",
        provider: "icloud",
        password: "abcd-efgh-ijkl-mnop",
      },
    ]);
    expect(created).toHaveBeenCalledWith({
      kind: "account",
      account: expect.objectContaining({ id: "account-1" }),
    });
  });

  it("iCloud でメールをオフにすると、カレンダーだけのアカウントとして追加する", async () => {
    await render("calendar");
    await act(async () => {
      button("iCloud")?.click();
    });
    await type('input[type="email"]', "me@icloud.com");
    await type('input[type="password"]', "abcd-efgh-ijkl-mnop");
    const mailSwitch = [
      ...document.body.querySelectorAll<HTMLElement>('[role="switch"]'),
    ].find((element) =>
      document
        .getElementById(element.getAttribute("aria-labelledby") ?? "")
        ?.textContent?.includes("メール"),
    );
    await act(async () => {
      mailSwitch?.click();
    });
    // 残ったカレンダーはオフにできない。
    const switches = [
      ...document.body.querySelectorAll<HTMLElement>('[role="switch"]'),
    ];
    expect(
      switches.map((element) => element.hasAttribute("data-disabled")),
    ).toEqual([false, true]);
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(mocks.calls).toEqual([]);
    expect(mocks.caldav).toEqual([
      {
        provider: "icloud",
        appleId: "me@icloud.com",
        password: "abcd-efgh-ijkl-mnop",
      },
    ]);
    expect(created).toHaveBeenCalledWith({
      kind: "caldav",
      accountId: "caldav-1",
      merged: false,
    });
  });

  it("iCloud でカレンダーをオフにすると、calendar: false で追加する", async () => {
    await render("mail");
    await act(async () => {
      button("iCloud")?.click();
    });
    await type('input[type="email"]', "me@icloud.com");
    await type('input[type="password"]', "pw");
    const calendarSwitch = [
      ...document.body.querySelectorAll<HTMLElement>('[role="switch"]'),
    ][1];
    await act(async () => {
      calendarSwitch?.click();
    });
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(mocks.calls).toEqual([
      {
        email: "me@icloud.com",
        provider: "icloud",
        password: "pw",
        calendar: false,
      },
    ]);
  });

  it("Apple ID がアドレスと違えば、メールはアドレスで、カレンダーは Apple ID で別に追加する", async () => {
    await render("mail");
    await act(async () => {
      button("iCloud")?.click();
    });
    await type('input[type="email"]', "me@icloud.com");
    await type('input[type="password"]', "pw");
    await act(async () => {
      button("Apple ID がこのアドレスと違う")?.click();
    });
    await type(
      'input[placeholder="Apple ID (メールアドレス)"]',
      "me@gmail.com",
    );
    await act(async () => {
      document.body
        .querySelector<HTMLFormElement>("form")
        ?.dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(mocks.calls).toEqual([
      {
        email: "me@icloud.com",
        provider: "icloud",
        password: "pw",
        calendar: false,
      },
    ]);
    expect(mocks.caldav).toEqual([
      { provider: "icloud", appleId: "me@gmail.com", password: "pw" },
    ]);
  });

  it("CalDAV サーバーは https:// を省いた URL でも追加できる", async () => {
    await render("calendar");
    await act(async () => {
      button("CalDAV サーバー")?.click();
    });
    const url = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="https://dav.example.com/"]',
    ) as HTMLInputElement;
    // type=url の検証で止めない。
    expect(url.type).toBe("text");
    expect(url.getAttribute("inputmode")).toBe("url");
    await type(
      'input[placeholder="https://dav.example.com/"]',
      "dav.example.com",
    );
    await type('input[autocomplete="username"]', "me");
    await type('input[type="password"]', "secret");
    const form = url.form as HTMLFormElement;
    expect(form.checkValidity()).toBe(true);
    await act(async () => {
      form.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    expect(mocks.caldav).toEqual([
      {
        provider: "generic",
        url: "dav.example.com",
        username: "me",
        password: "secret",
      },
    ]);
    expect(created).toHaveBeenCalledWith({
      kind: "caldav",
      accountId: "caldav-1",
      merged: false,
    });
  });
});
