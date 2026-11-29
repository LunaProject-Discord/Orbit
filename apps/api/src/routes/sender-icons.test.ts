import { Hono } from "hono";
import { describe, expect, it } from "vitest";
import type { AppEnv } from "../context.js";
import type { IconSource, SenderIconService } from "../lib/sender-icons.js";
import { senderIconRoutes } from "./sender-icons.js";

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
});
