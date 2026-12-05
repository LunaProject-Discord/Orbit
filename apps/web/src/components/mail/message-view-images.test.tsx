// @vitest-environment happy-dom

import type { ImageSender } from "@orbit/core/remote-images";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MessageView } from "@/components/mail/message-view";
import type { MailboxSummary, MessageDetail, ThreadMessage } from "@/lib/api";
import { resetImageSendersForTest } from "@/lib/image-senders";
import { resetPreferences, updatePreferences } from "@/lib/preferences";

const data = vi.hoisted(() => ({
  thread: [] as unknown[],
  detail: null as unknown,
  saved: [] as unknown[],
}));

vi.mock("@/lib/offline", async (original) => ({
  ...(await original<typeof import("@/lib/offline")>()),
  peekThread: () => ({ value: data.thread, network: true, at: Date.now() }),
  peekMessage: () => ({ value: data.detail, network: true, at: Date.now() }),
  isFresh: () => true,
  getThread: () => new Promise(() => {}),
  getMessage: () => new Promise(() => {}),
  loadSavedThread: async () => null,
  loadSavedMessage: async () => null,
  fetchAttachment: () => new Promise(() => {}),
}));

vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  getRemoteImageSettings: () => Promise.reject(new Error("offline")),
  createImageSender: async (kind: string, value: string) => {
    data.saved.push({ kind, value });
    return {
      id: `s-${data.saved.length}`,
      kind,
      value,
      createdAt: "2026-12-01T00:00:00.000Z",
    } as ImageSender;
  },
}));

function mailbox(
  id: string,
  specialUse: MailboxSummary["specialUse"],
): MailboxSummary {
  return {
    id,
    accountId: "account",
    parentId: null,
    path: id,
    name: id,
    specialUse,
    sortOrder: null,
    lastSyncedAt: null,
    totalCount: 0,
    unreadCount: 0,
  };
}

const MAILBOXES = [
  mailbox("inbox", "inbox"),
  mailbox("spam", "junk"),
  mailbox("bin", "trash"),
];

const BODY =
  '<p>本文</p><img src="https://example.com/photo.jpg" width="300"><img src="https://example.com/pixel.gif" width="1" height="1">';

function setMessage({
  mailboxIds = ["inbox"],
  junked,
  from = "news@shop.example",
  warnings = [],
  body = BODY,
}: {
  mailboxIds?: string[];
  junked?: boolean;
  from?: string;
  warnings?: string[];
  body?: string;
} = {}) {
  const thread: ThreadMessage = {
    id: "m1",
    accountId: "account",
    threadKey: "t1",
    subject: "お知らせ",
    from: [{ address: from }],
    to: [{ address: "me@example.test" }],
    cc: [],
    receivedAt: "2026-12-01T00:00:00.000Z",
    snippet: "本文",
    hasAttachments: false,
    seen: true,
    flagged: false,
    answered: false,
    draft: false,
    mailboxIds,
    ...(junked === undefined ? {} : { junked }),
  };
  const detail: MessageDetail = {
    ...thread,
    threadKey: "t1",
    bcc: [],
    replyTo: [],
    senderCheck: {
      verified: false,
      warnings: warnings as never,
      claimed: null,
    },
    sentAt: null,
    size: 100,
    bodyText: null,
    bodyHtml: body,
    bodyFetchedAt: "2026-12-01T00:00:00.000Z",
    attachments: [],
    imageCheck: null,
  };
  data.thread = [thread];
  data.detail = detail;
}

describe("本文の外部の画像", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    resetPreferences();
    resetImageSendersForTest();
    data.saved = [];
    // 差出人のアイコンなどの取得は、サーバーに届かないものとして扱う。
    vi.stubGlobal("fetch", async () => new Response(null, { status: 404 }));
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
  });

  function render() {
    act(() => {
      root.render(
        <MessageView
          messageId="m1"
          refreshKey={0}
          summary={null}
          accounts={[]}
          mailboxes={MAILBOXES}
          onAction={() => {}}
          moveRequest={0}
          composeRequest={null}
          onCompose={() => {}}
          onQuickReply={async () => true}
          onSearchAddress={() => {}}
          onComposeTo={() => {}}
          signatureRules={[]}
          onContactSignature={() => {}}
          onThreadSignature={() => {}}
          onBack={() => {}}
          onStep={() => {}}
          canStep={{ previous: false, next: false }}
          onMissing={() => {}}
        />,
      );
    });
  }

  const srcDoc = () =>
    container.querySelector("iframe")?.getAttribute("srcdoc") ?? "";
  const button = (label: string) =>
    [...container.querySelectorAll("button")].find(
      (item) => item.textContent?.trim() === label,
    );
  const click = (label: string) => {
    const target = button(label);
    expect(target, label).toBeDefined();
    act(() => target?.click());
  };

  it("自動: 追跡用の画像を外して表示し、「外した画像も表示」ですべて表示する", () => {
    setMessage();
    render();
    expect(srcDoc()).toContain("img-src data: https:");
    expect(srcDoc()).toContain("https://example.com/photo.jpg");
    expect(srcDoc()).not.toContain("https://example.com/pixel.gif");
    expect(container.textContent).toContain(
      "追跡用と判定した画像を 1 個表示していません。",
    );
    click("外した画像も表示");
    expect(srcDoc()).toContain("https://example.com/pixel.gif");
    expect(container.textContent).not.toContain("追跡用と判定した画像");
  });

  it("自動: 迷惑メールのフォルダのメールは表示せず、押すと追跡用の画像を外して表示する", () => {
    setMessage({ mailboxIds: ["spam"] });
    render();
    expect(srcDoc()).toContain('img-src data:"');
    expect(container.textContent).toContain(
      "迷惑メールのフォルダにあるため、外部の画像は表示していません。追跡用と判定した画像が 1 個あります。",
    );
    click("追跡用以外の画像を表示");
    expect(srcDoc()).toContain("img-src data: https:");
    expect(srcDoc()).not.toContain("https://example.com/pixel.gif");
    // 自動の設定では、今後も表示するかは聞かない。
    expect(container.textContent).not.toContain("今後も画像を表示しますか?");
    // 二段構え: 追跡用の画像は、次の帯から表示する。
    expect(container.textContent).toContain(
      "追跡用と判定した画像を 1 個表示していません。",
    );
    click("外した画像も表示");
    expect(srcDoc()).toContain("https://example.com/pixel.gif");
  });

  it("すべて表示: 迷惑メールでもすべて表示し、帯を出さない", () => {
    updatePreferences({ remoteImages: "all" });
    setMessage({ mailboxIds: ["spam"] });
    render();
    expect(srcDoc()).toContain("https://example.com/pixel.gif");
    expect(srcDoc()).toContain("img-src data: https:");
    expect(container.querySelector("button")?.textContent).not.toContain(
      "画像",
    );
  });

  it("常に確認: 表示した後に今後も表示するかを聞き、選んだ差出人を保存する", async () => {
    updatePreferences({ remoteImages: "confirm" });
    setMessage();
    render();
    expect(srcDoc()).toContain('img-src data:"');
    click("追跡用以外の画像を表示");
    expect(container.textContent).toContain("今後も画像を表示しますか?");
    expect(button("news@shop.example を常に表示")).toBeDefined();
    expect(button("shop.example を常に表示")).toBeDefined();
    await act(async () => button("shop.example を常に表示")?.click());
    expect(data.saved).toEqual([{ kind: "domain", value: "shop.example" }]);
    expect(container.textContent).not.toContain("今後も画像を表示しますか?");
    // 保存した後は、追跡用の画像を外した帯に戻る。
    expect(container.textContent).toContain("追跡用と判定した画像を 1 個");
  });

  it("常に確認: フリーメールのドメインは選択肢に出さない", () => {
    updatePreferences({ remoteImages: "confirm" });
    setMessage({ from: "friend@gmail.com" });
    render();
    click("追跡用以外の画像を表示");
    expect(button("friend@gmail.com を常に表示")).toBeDefined();
    expect(button("gmail.com を常に表示")).toBeUndefined();
    click("今回だけ");
    expect(container.textContent).not.toContain("今後も画像を表示しますか?");
    expect(data.saved).toEqual([]);
  });

  it("常に確認: 許可した差出人でも、差出人の確認に警告があれば表示しない", () => {
    updatePreferences({ remoteImages: "confirm" });
    window.localStorage.setItem(
      "mail.remote-images.v1",
      JSON.stringify({
        senders: [
          {
            id: "1",
            kind: "domain",
            value: "shop.example",
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        lists: [],
      }),
    );
    setMessage({ warnings: ["dmarc_fail"] });
    render();
    expect(srcDoc()).toContain('img-src data:"');
    click("追跡用以外の画像を表示");
    expect(container.textContent).not.toContain("今後も画像を表示しますか?");
  });

  it("常に確認: 許可した差出人のメールは、確認せずに表示する", () => {
    updatePreferences({ remoteImages: "confirm" });
    window.localStorage.setItem(
      "mail.remote-images.v1",
      JSON.stringify({
        senders: [
          {
            id: "1",
            kind: "address",
            value: "news@shop.example",
            createdAt: "2026-12-01T00:00:00.000Z",
          },
        ],
        lists: [],
      }),
    );
    setMessage();
    render();
    expect(srcDoc()).toContain("img-src data: https:");
    expect(srcDoc()).not.toContain("https://example.com/pixel.gif");
  });

  const LINK_BODY =
    '<p>本文</p><a href="https://evil.example/login">ログイン</a>';

  it("迷惑メールのフォルダのメールはリンクを無効にし、「リンクを有効にする」で戻す", () => {
    setMessage({ mailboxIds: ["spam"], body: LINK_BODY });
    render();
    expect(srcDoc()).not.toContain('href="https://evil.example/login"');
    expect(srcDoc()).toContain('data-orbit-link="https://evil.example/login"');
    expect(srcDoc()).toContain('title="https://evil.example/login"');
    expect(container.textContent).toContain(
      "迷惑メールのフォルダにあるため、リンクを無効にしています。",
    );
    click("リンクを有効にする");
    expect(srcDoc()).toContain('href="https://evil.example/login"');
    expect(container.textContent).not.toContain("リンクを無効にしています");
  });

  it("迷惑メールのフォルダからごみ箱へ移したメールも、画像とリンクを迷惑メールと同じに扱う", () => {
    setMessage({
      mailboxIds: ["bin"],
      junked: true,
      body: `${BODY}<a href="https://evil.example/login">ログイン</a>`,
    });
    render();
    expect(srcDoc()).toContain('img-src data:"');
    expect(srcDoc()).not.toContain('href="https://evil.example/login"');
    expect(container.textContent).toContain(
      "迷惑メールのフォルダから移したメールのため、外部の画像は表示していません。",
    );
    expect(container.textContent).toContain(
      "迷惑メールのフォルダから移したメールのため、リンクを無効にしています。",
    );
  });

  it("迷惑メールだったことがないごみ箱のメールは、ふつうに表示する", () => {
    setMessage({ mailboxIds: ["bin"], body: LINK_BODY });
    render();
    expect(srcDoc()).toContain('href="https://evil.example/login"');
    expect(container.textContent).not.toContain("リンクを無効にしています");
  });

  it("junked でも、ごみ箱以外にあれば (受信トレイへ戻した直後など) 迷惑メール扱いにしない", () => {
    setMessage({ mailboxIds: ["inbox"], junked: true, body: LINK_BODY });
    render();
    expect(srcDoc()).toContain('href="https://evil.example/login"');
  });

  it("迷惑メールでなければリンクはそのままで、帯も出さない", () => {
    setMessage({ body: LINK_BODY });
    render();
    expect(srcDoc()).toContain('href="https://evil.example/login"');
    expect(container.textContent).not.toContain("リンクを無効にしています");
  });
});
