import { describe, expect, it } from "vitest";
import { GraphClient, GraphError, mailboxPath } from "./graph-client.js";

type Call = { url: string; headers: Record<string, string> };

function setup(responses: Response[]) {
  const calls: Call[] = [];
  const tokens: boolean[] = [];
  const waits: number[] = [];
  let issued = 0;
  const client = new GraphClient({
    getToken: async (force) => {
      tokens.push(force);
      if (force || issued === 0) issued++;
      return `token-${issued}`;
    },
    fetchFn: (async (url: unknown, init?: RequestInit) => {
      calls.push({
        url: String(url),
        headers: init?.headers as Record<string, string>,
      });
      const response = responses.shift();
      if (!response) throw new Error("応答が足りません");
      return response;
    }) as typeof fetch,
    sleep: async (ms) => {
      waits.push(ms);
    },
  });
  return { client, calls, tokens, waits };
}

describe("GraphClient", () => {
  it("トークンと不変 ID の指定を付けて呼び出す", async () => {
    const { client, calls } = setup([Response.json({ value: [1] })]);
    expect(await client.get("/me/mailFolders")).toEqual({ value: [1] });
    expect(calls[0]?.url).toBe(
      "https://graph.microsoft.com/v1.0/me/mailFolders",
    );
    expect(calls[0]?.headers.Authorization).toBe("Bearer token-1");
    expect(calls[0]?.headers.Prefer).toContain('IdType="ImmutableId"');
  });

  it("401 ならトークンを取り直して 1 回だけやり直す", async () => {
    const { client, calls, tokens } = setup([
      new Response(null, { status: 401 }),
      Response.json({ ok: true }),
    ]);
    expect(await client.get("/me")).toEqual({ ok: true });
    expect(tokens).toEqual([false, true, false]);
    expect(calls[1]?.headers.Authorization).toBe("Bearer token-2");

    const again = setup([
      new Response(null, { status: 401 }),
      Response.json(
        { error: { code: "InvalidAuthenticationToken", message: "x" } },
        { status: 401 },
      ),
    ]);
    await expect(again.client.get("/me")).rejects.toMatchObject({
      status: 401,
      code: "InvalidAuthenticationToken",
    });
  });

  it("制限 (429) は Retry-After の時間だけ待ってやり直す", async () => {
    const { client, waits } = setup([
      new Response(null, { status: 429, headers: { "Retry-After": "7" } }),
      new Response(null, { status: 503 }),
      Response.json({ ok: true }),
    ]);
    expect(await client.get("/me")).toEqual({ ok: true });
    expect(waits).toEqual([7_000, 4_000]);
  });

  it("再試行しても直らなければエラーにする", async () => {
    const { client, calls } = setup(
      Array.from({ length: 4 }, () => new Response(null, { status: 429 })),
    );
    await expect(client.get("/me")).rejects.toBeInstanceOf(GraphError);
    expect(calls).toHaveLength(4);
  });

  it("一時的な障害 (502) もやり直す", async () => {
    const { client, waits } = setup([
      new Response(null, { status: 502 }),
      Response.json({ ok: true }),
    ]);
    expect(await client.get("/me")).toEqual({ ok: true });
    expect(waits).toEqual([2_000]);
  });

  it("説明の無い 503 でも、どの呼び出しが失敗したかを記録用に残す", async () => {
    const { client } = setup(
      Array.from(
        { length: 4 },
        () =>
          new Response("<html>Service Unavailable</html>", {
            status: 503,
            headers: { "request-id": "abc-123" },
          }),
      ),
    );
    const error = (await client
      .get("/me/mailFolders/inbox/messages/delta?$deltatoken=secret")
      .catch((cause) => cause)) as GraphError;
    expect(error.message).toBe("HTTP 503");
    expect(error.serverFault).toBe(true);
    expect(error.detail).toBe(
      "HTTP 503, GET /me/mailFolders/inbox/messages/delta, request-id abc-123",
    );
  });

  it("説明のあるエラーは、説明に呼び出しを添える", async () => {
    const { client } = setup([
      Response.json(
        { error: { code: "ErrorItemNotFound", message: "not found" } },
        { status: 404 },
      ),
    ]);
    const error = (await client
      .get("/me/messages/x")
      .catch((cause) => cause)) as GraphError;
    expect(error.serverFault).toBe(false);
    expect(error.detail).toBe(
      "not found (HTTP 404, ErrorItemNotFound, GET /me/messages/x)",
    );
  });

  it("やり直しとあきらめた失敗を、呼び出しと request-id を添えて記録する", async () => {
    const logs: string[] = [];
    const responses = [
      new Response(null, { status: 503, headers: { "request-id": "r-1" } }),
      Response.json(
        { error: { code: "UnknownError", message: "" } },
        { status: 503, headers: { "request-id": "r-2" } },
      ),
    ];
    const client = new GraphClient({
      getToken: async () => "token",
      fetchFn: (async () =>
        responses.shift() ??
        new Response(null, { status: 503 })) as typeof fetch,
      sleep: async () => {},
      log: (message) => logs.push(message),
    });
    // 1 回目はやり直しの後に 2 回目の応答、以降は説明の無い 503 が続く。
    await expect(
      client.get("/me/mailFolders/inbox/messages/delta?$deltatoken=secret"),
    ).rejects.toBeInstanceOf(GraphError);
    expect(logs).toEqual([
      "Microsoft Graph が HTTP 503 を返しました。2 秒後にやり直します (1/3 回目): GET /me/mailFolders/inbox/messages/delta, request-id r-1",
      "Microsoft Graph が HTTP 503 を返しました。4 秒後にやり直します (2/3 回目): GET /me/mailFolders/inbox/messages/delta, request-id r-2",
      "Microsoft Graph が HTTP 503 を返しました。8 秒後にやり直します (3/3 回目): GET /me/mailFolders/inbox/messages/delta",
      "Microsoft Graph の呼び出しに失敗しました: HTTP 503, GET /me/mailFolders/inbox/messages/delta",
    ]);
    expect(logs.join("\n")).not.toContain("secret");
  });

  it("無ければ無いでよい 404 は記録せず、接続の失敗は理由を記録する", async () => {
    const logs: string[] = [];
    const client = new GraphClient({
      getToken: async () => "token",
      fetchFn: (async (url: unknown) => {
        if (String(url).endsWith("/archive")) {
          return new Response(null, { status: 404 });
        }
        throw new TypeError("fetch failed", {
          cause: Object.assign(new Error("connect ECONNRESET"), {
            code: "ECONNRESET",
          }),
        });
      }) as typeof fetch,
      log: (message) => logs.push(message),
    });
    await expect(client.get("/me/mailFolders/archive")).rejects.toMatchObject({
      status: 404,
    });
    expect(logs).toEqual([]);
    await expect(client.get("/me/mailFolders/inbox")).rejects.toThrow(
      "fetch failed",
    );
    expect(logs).toHaveLength(1);
    expect(logs[0]).toContain(
      "Microsoft Graph に接続できませんでした: GET /me/mailFolders/inbox: ",
    );
    expect(logs[0]).toContain("ECONNRESET");
  });

  it("差分取得の続きが無効になったことを判別できる", async () => {
    const { client } = setup([
      Response.json(
        { error: { code: "SyncStateNotFound", message: "gone" } },
        { status: 410 },
      ),
    ]);
    const error = await client.get("/me").catch((cause) => cause);
    expect((error as GraphError).syncStateInvalid).toBe(true);
    expect((error as GraphError).notFound).toBe(false);
  });

  it("Graph 以外の URL にはトークンを送らない", async () => {
    const { client, calls } = setup([]);
    await expect(
      client.get("https://graph.microsoft.com.example.com/v1.0/me"),
    ).rejects.toThrow();
    expect(calls).toHaveLength(0);
  });
});

describe("mailboxPath (共有メールボックス)", () => {
  it("/me の呼び出しを /users/{アドレス} に置き換える", () => {
    expect(mailboxPath("/me/mailFolders?$top=1", "team@example.com")).toBe(
      "/users/team%40example.com/mailFolders?$top=1",
    );
    expect(mailboxPath("/me/sendMail", "team@example.com")).toBe(
      "/users/team%40example.com/sendMail",
    );
    expect(mailboxPath("/me?$select=mail", "a+b@example.com")).toBe(
      "/users/a%2Bb%40example.com?$select=mail",
    );
  });

  it("共有メールボックスでないときと、/me で始まらない呼び出しはそのまま", () => {
    expect(mailboxPath("/me/mailFolders", null)).toBe("/me/mailFolders");
    expect(mailboxPath("/subscriptions", "team@example.com")).toBe(
      "/subscriptions",
    );
    expect(mailboxPath("/messages/me", "team@example.com")).toBe(
      "/messages/me",
    );
    expect(mailboxPath("/meetings", "team@example.com")).toBe("/meetings");
  });

  it("GraphClient に渡すと、共有メールボックスの URL で呼び出す", async () => {
    const urls: string[] = [];
    const client = new GraphClient({
      getToken: async () => "token",
      mailbox: "team@example.com",
      fetchFn: (async (url: unknown) => {
        urls.push(String(url));
        return Response.json({ value: [] });
      }) as typeof fetch,
    });
    await client.get("/me/mailFolders/inbox");
    // 差分取得の続き (完全な URL) は、Graph が返したまま使う。
    await client.get(
      "https://graph.microsoft.com/v1.0/users/team%40example.com/messages/delta?$deltatoken=x",
    );
    expect(urls).toEqual([
      "https://graph.microsoft.com/v1.0/users/team%40example.com/mailFolders/inbox",
      "https://graph.microsoft.com/v1.0/users/team%40example.com/messages/delta?$deltatoken=x",
    ]);
  });
});
