import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import type { IconSource, SenderIconService } from "../lib/sender-icons.js";
import { iconHash, MAX_BATCH_ITEMS, senderIconRoutes } from "./sender-icons.js";

/** 頼まれた取得元を覚えておき、何も見つからなかったことにする、取得の代わり。 */
function setup(allowed: boolean) {
  const asked: IconSource[][] = [];
  const refreshes: boolean[] = [];
  const icons = {
    find: async (
      _address: string,
      sources: IconSource[],
      options?: { refresh?: boolean },
    ) => {
      asked.push(sources);
      refreshes.push(options?.refresh === true);
      return null;
    },
  } as unknown as SenderIconService;
  const app = new Hono<AppEnv>();
  app.use(async (c, next) => {
    c.set("user", { id: "u1" } as AppEnv["Variables"]["user"]);
    await next();
  });
  app.route(
    "/sender-icons",
    senderIconRoutes({ icons, allowGravatar: async () => allowed }),
  );
  const get = (sources: string, headers: Record<string, string> = {}) =>
    app.request(
      `/sender-icons?address=a@example.com&sources=${encodeURIComponent(sources)}`,
      { headers },
    );
  return { asked, refreshes, get };
}

describe("差出人のアイコンの受け口", () => {
  it("Gravatar の設定がオフなら、端末が頼んでも Gravatar を外す", async () => {
    const { asked, get } = setup(false);
    expect((await get("bimi,gravatar,favicon")).status).toBe(204);
    expect(asked).toEqual([["bimi", "favicon"]]);
  });

  it("Gravatar だけを頼まれて設定がオフなら、何も探さない", async () => {
    const { asked, get } = setup(false);
    expect((await get("gravatar")).status).toBe(204);
    expect(asked).toEqual([]);
  });

  it("設定がオンなら、頼まれた順のまま探す", async () => {
    const { asked, get } = setup(true);
    await get("gravatar,favicon");
    expect(asked).toEqual([["gravatar", "favicon"]]);
  });

  it("更新の見出しがあるときだけ、サーバーの控えも古ければ取り直すよう頼む", async () => {
    const { refreshes, get } = setup(false);
    await get("favicon");
    await get("favicon", { "X-Icon-Refresh": "1" });
    expect(refreshes).toEqual([false, true]);
  });

  it("ETag にサーバーの版を含め、同じなら 304、版が変われば中身を返す", async () => {
    const make = (cacheTag: string) => {
      const app = new Hono<AppEnv>();
      app.use(async (c, next) => {
        c.set("user", { id: "u1" } as AppEnv["Variables"]["user"]);
        await next();
      });
      app.route(
        "/sender-icons",
        senderIconRoutes({
          icons: {
            find: async () => ({
              contentType: "image/png",
              data: Buffer.from("png"),
              source: "favicon" as const,
            }),
          },
          allowGravatar: async () => false,
          cacheTag,
        }),
      );
      return (headers: Record<string, string> = {}) =>
        app.request("/sender-icons?address=a@example.com&sources=favicon", {
          headers,
        });
    };
    const before = make("1.0.0+aaa");
    const first = await before();
    const etag = first.headers.get("etag") ?? "";
    expect(first.status).toBe(200);
    expect(first.headers.get("cache-control")).toContain("no-cache");
    expect((await before({ "if-none-match": etag })).status).toBe(304);
    // デプロイで版が変わると、端末の控えは使わない。
    const after = make("1.0.1+bbb");
    expect((await after({ "if-none-match": etag })).status).toBe(200);
  });

  it("まとめて探す: 覚えているものだけから返し、Gravatar は設定がオフなら外し、同じ hash なら中身を送らない", async () => {
    const asked: { address: string; sources: IconSource[] }[][] = [];
    const png = {
      contentType: "image/png",
      data: Buffer.from("png"),
      source: "favicon" as const,
    };
    const icons = {
      find: async () => null,
      findCached: async (
        items: { address: string; sources: IconSource[] }[],
      ) => {
        asked.push(items);
        return [png, null, "unknown" as const, png];
      },
    } as unknown as SenderIconService;
    const app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: "u1" } as AppEnv["Variables"]["user"]);
      await next();
    });
    app.route(
      "/sender-icons",
      senderIconRoutes({ icons, allowGravatar: async () => false }),
    );
    const response = await app.request("/sender-icons/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: [
          { address: "a@a.example", sources: ["gravatar", "favicon"] },
          { address: "b@b.example", sources: ["favicon", "unknown"] },
          { address: "c@c.example", sources: ["favicon"] },
          {
            address: "d@d.example",
            sources: ["favicon"],
            known: iconHash(png),
          },
        ],
      }),
    });
    expect(response.status).toBe(200);
    expect(asked).toEqual([
      [
        { address: "a@a.example", sources: ["favicon"] },
        { address: "b@b.example", sources: ["favicon"] },
        { address: "c@c.example", sources: ["favicon"] },
        { address: "d@d.example", sources: ["favicon"] },
      ],
    ]);
    const { icons: result } = (await response.json()) as {
      icons: Record<string, unknown>[];
    };
    expect(result).toEqual([
      {
        status: "found",
        hash: iconHash(png),
        source: "favicon",
        contentType: "image/png",
        data: Buffer.from("png").toString("base64"),
      },
      { status: "none", hash: "none" },
      { status: "unknown" },
      { status: "same", hash: iconHash(png) },
    ]);
  });

  it("まとめて探す件数には上限がある", async () => {
    const app = new Hono<AppEnv>();
    app.use(async (c, next) => {
      c.set("user", { id: "u1" } as AppEnv["Variables"]["user"]);
      await next();
    });
    app.route(
      "/sender-icons",
      senderIconRoutes({
        icons: { findCached: async () => [] } as unknown as SenderIconService,
        allowGravatar: async () => true,
      }),
    );
    const response = await app.request("/sender-icons/batch", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        items: Array.from({ length: MAX_BATCH_ITEMS + 1 }, () => ({
          address: "a@a.example",
          sources: ["favicon"],
        })),
      }),
    });
    expect(response.status).toBe(400);
  });

  it("1 件ずつの取得でも、まとめて探すときに使う hash を返す", async () => {
    const { get } = setup(true);
    expect((await get("favicon")).headers.get("x-icon-hash")).toBe("none");
  });
});
