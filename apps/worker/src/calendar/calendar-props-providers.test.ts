/**
 * 各プロバイダの updateCalendar (カレンダーの名前・説明・色の書き戻し) が送る要求と結果を確かめる。
 */
import { describe, expect, it } from "vitest";
import { createCaldavProvider } from "./caldav/index.js";
import { createGoogleProvider } from "./google/index.js";
import { createMicrosoftProvider } from "./microsoft/index.js";
import type { ProviderContext } from "./provider.js";
import {
  makeCalendarRow,
  makeProviderContext,
} from "./testing/provider-contract.js";

type Sent = { method: string; url: string; body: string };

function recorder(
  respond: (sent: Sent) => { status: number; body?: string; json?: unknown },
) {
  const sent: Sent[] = [];
  const fetchFn = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const entry: Sent = {
      method: init?.method ?? "GET",
      url: input.toString(),
      body: typeof init?.body === "string" ? init.body : "",
    };
    sent.push(entry);
    const answer = respond(entry);
    const body =
      answer.json !== undefined ? JSON.stringify(answer.json) : answer.body;
    return new Response(body ?? null, {
      status: answer.status,
      headers: {
        "content-type":
          answer.json !== undefined ? "application/json" : "application/xml",
      },
    });
  }) as typeof fetch;
  return { sent, fetchFn };
}

describe("Google の updateCalendar", () => {
  it("持ち主は名前・説明をカレンダーに、色はカレンダーの一覧に書く", async () => {
    const { sent, fetchFn } = recorder((entry) =>
      entry.url.includes("/calendarList/")
        ? { status: 200, json: { backgroundColor: "#336699" } }
        : { status: 200, json: { summary: "仕事", description: "説明" } },
    );
    const provider = createGoogleProvider();
    const result = await provider.updateCalendar?.(
      makeProviderContext({ fetchFn }),
      makeCalendarRow({
        remoteId: "work@example.com",
        providerState: { accessRole: "owner" },
      }),
      { name: "仕事", description: "説明", color: "#336699" },
    );
    expect(result).toEqual({
      written: { name: "仕事", description: "説明", color: "#336699" },
      skipped: [],
    });
    const list = sent.find((entry) => entry.url.includes("/calendarList/"));
    expect(list?.method).toBe("PATCH");
    expect(list?.url).toContain("colorRgbFormat=true");
    expect(JSON.parse(list?.body ?? "{}")).toEqual({
      backgroundColor: "#336699",
      foregroundColor: "#ffffff",
    });
    const own = sent.find((entry) => entry.url.includes("/calendars/"));
    expect(JSON.parse(own?.body ?? "{}")).toEqual({
      summary: "仕事",
      description: "説明",
    });
  });

  it("持ち主でなければ名前は自分だけの名前にし、説明は書かない", async () => {
    const { sent, fetchFn } = recorder(() => ({
      status: 200,
      json: { summaryOverride: "共有", summary: "元" },
    }));
    const provider = createGoogleProvider();
    const result = await provider.updateCalendar?.(
      makeProviderContext({ fetchFn }),
      makeCalendarRow({
        remoteId: "shared@example.com",
        providerState: { accessRole: "reader" },
      }),
      { name: "共有", description: "説明" },
    );
    expect(result).toEqual({
      written: { name: "共有" },
      skipped: ["description"],
    });
    expect(sent).toHaveLength(1);
    expect(JSON.parse(sent[0]?.body ?? "{}")).toEqual({
      summaryOverride: "共有",
    });
  });
});

describe("Google の updateCalendar の権限", () => {
  it("書き換えの権限が無ければ同期先へは書かず、Orbit だけの値にする", async () => {
    const { sent, fetchFn } = recorder(() => ({ status: 200, json: {} }));
    const ctx = makeProviderContext({ fetchFn });
    ctx.account.oauthScopes = [
      "https://www.googleapis.com/auth/calendar.events",
      "https://www.googleapis.com/auth/calendar.calendarlist.readonly",
    ].join(" ");
    const result = await createGoogleProvider().updateCalendar?.(
      ctx,
      makeCalendarRow({
        remoteId: "work@example.com",
        providerState: { accessRole: "owner" },
      }),
      { name: "仕事", description: "説明", color: "#336699" },
    );
    expect(sent).toEqual([]);
    expect(result?.written).toEqual({});
    expect(new Set(result?.skipped)).toEqual(
      new Set(["name", "description", "color"]),
    );
  });

  it("権限不足 (403) はアカウントの同期を止めず、書けなかった項目にする", async () => {
    const { fetchFn } = recorder(() => ({
      status: 403,
      json: {
        error: {
          code: 403,
          message: "Request had insufficient authentication scopes.",
          errors: [{ reason: "insufficientPermissions" }],
          status: "PERMISSION_DENIED",
          details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
        },
      },
    }));
    const result = await createGoogleProvider().updateCalendar?.(
      makeProviderContext({ fetchFn }),
      makeCalendarRow({
        remoteId: "shared@example.com",
        providerState: { accessRole: "reader" },
      }),
      { name: "共有", color: "#336699" },
    );
    expect(result?.written).toEqual({});
    expect(new Set(result?.skipped)).toEqual(new Set(["name", "color"]));
  });
});

describe("Microsoft の updateCalendar", () => {
  it("色は近い既定の色にし、説明は書かない", async () => {
    const { sent, fetchFn } = recorder((entry) => ({
      status: 200,
      json: JSON.parse(entry.body).color
        ? { color: JSON.parse(entry.body).color, hexColor: "" }
        : { name: JSON.parse(entry.body).name },
    }));
    const provider = createMicrosoftProvider();
    const ctx = makeProviderContext({ fetchFn });
    ctx.account.protocol = "graph";
    ctx.account.provider = "microsoft";
    const result = await provider.updateCalendar?.(
      ctx,
      makeCalendarRow({ source: "microsoft", remoteId: "AAA" }),
      { name: "予定表", description: "説明", color: "#ff0000" },
    );
    expect(result?.written.name).toBe("予定表");
    expect(result?.written.color).toMatch(/^#[0-9a-f]{6}$/i);
    expect(result?.skipped).toEqual(["description"]);
    expect(sent.every((entry) => entry.method === "PATCH")).toBe(true);
    const color = sent.find((entry) => JSON.parse(entry.body).color);
    expect(JSON.parse(color?.body ?? "{}").color).toMatch(/^light/);
  });
});

describe("CalDAV の updateCalendar", () => {
  const ctxWith = (fetchFn: typeof fetch): ProviderContext => {
    const base = makeProviderContext();
    return {
      ...base,
      account: {
        ...base.account,
        provider: "generic",
        authType: "password",
        username: "user",
        caldavUrl: "https://dav.example.com/",
        mailEnabled: false,
      },
      auth: { type: "password", username: "user", password: "secret" },
      fetchFn,
    };
  };
  const calendar = makeCalendarRow({
    source: "caldav",
    remoteId: "https://dav.example.com/cal/work/",
    url: "https://dav.example.com/cal/work/",
  });
  const multistatus = (ok: string, failed: string[], dependency: string[]) =>
    `<?xml version="1.0"?>
<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav" xmlns:ic="http://apple.com/ns/ical/">
  <d:response><d:href>/cal/work/</d:href>
    ${ok ? `<d:propstat><d:prop>${ok}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat>` : ""}
    ${failed.length > 0 ? `<d:propstat><d:prop>${failed.join("")}</d:prop><d:status>HTTP/1.1 403 Forbidden</d:status></d:propstat>` : ""}
    ${dependency.length > 0 ? `<d:propstat><d:prop>${dependency.join("")}</d:prop><d:status>HTTP/1.1 424 Failed Dependency</d:status></d:propstat>` : ""}
  </d:response>
</d:multistatus>`;

  it("PROPPATCH で名前・説明・色を書き、色は Apple の形にする", async () => {
    const { sent, fetchFn } = recorder(() => ({
      status: 207,
      body: multistatus(
        "<d:displayname/><c:calendar-description/><ic:calendar-color/>",
        [],
        [],
      ),
    }));
    const provider = createCaldavProvider({ isPrivateHost: async () => false });
    const result = await provider.updateCalendar?.(ctxWith(fetchFn), calendar, {
      name: "仕事",
      description: null,
      color: "#336699",
    });
    expect(result).toEqual({
      written: { name: "仕事", description: null, color: "#336699" },
      skipped: [],
    });
    expect(sent[0]?.method).toBe("PROPPATCH");
    expect(sent[0]?.body).toContain("<d:displayname>仕事</d:displayname>");
    expect(sent[0]?.body).toContain(
      "<ic:calendar-color>#336699FF</ic:calendar-color>",
    );
    expect(sent[0]?.body).toContain(
      "<d:remove><d:prop><c:calendar-description/>",
    );
  });

  it("受け付けない項目があれば、それを外して残りを書き直す", async () => {
    const { sent, fetchFn } = recorder(() =>
      sent.length === 1
        ? {
            status: 207,
            body: multistatus(
              "",
              ["<ic:calendar-color/>"],
              ["<d:displayname/>"],
            ),
          }
        : { status: 207, body: multistatus("<d:displayname/>", [], []) },
    );
    const provider = createCaldavProvider({ isPrivateHost: async () => false });
    const result = await provider.updateCalendar?.(ctxWith(fetchFn), calendar, {
      name: "仕事",
      color: "#336699",
    });
    expect(result).toEqual({ written: { name: "仕事" }, skipped: ["color"] });
    expect(sent).toHaveLength(2);
    expect(sent[1]?.body).toContain("displayname");
    expect(sent[1]?.body).not.toContain("calendar-color");
  });
});
