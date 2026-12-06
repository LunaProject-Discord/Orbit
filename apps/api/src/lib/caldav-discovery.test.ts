import { describe, expect, it } from "vitest";
import { type CaldavProbeResult, discoverCaldav } from "./caldav-discovery.js";

const deps = (
  srv: { name: string; port: number }[],
  probe: CaldavProbeResult | null,
) => ({
  resolveSrv: async () =>
    srv.map((item) => ({ ...item, priority: 0, weight: 0 })),
  probe: async () => probe,
});

describe("discoverCaldav", () => {
  it("SRV レコードがあれば、その接続先を使う", async () => {
    expect(
      await discoverCaldav(
        "example.jp",
        deps([{ name: "dav.example.jp.", port: 8443 }], null),
      ),
    ).toBe("https://dav.example.jp:8443/");
  });

  it(".well-known/caldav が CalDAV らしく応えれば、ドメインを起点にする", async () => {
    expect(
      await discoverCaldav(
        "example.jp",
        deps([], {
          status: 401,
          dav: "1, 3, calendar-access",
          redirected: false,
        }),
      ),
    ).toBe("https://example.jp/");
    expect(
      await discoverCaldav(
        "example.jp",
        deps([], { status: 401, dav: null, redirected: true }),
      ),
    ).toBe("https://example.jp/");
  });

  it("CalDAV らしくない応答では見つからない", async () => {
    for (const probe of [
      { status: 404, dav: null, redirected: false },
      { status: 200, dav: null, redirected: true },
      { status: 401, dav: null, redirected: false },
      null,
    ]) {
      expect(await discoverCaldav("example.jp", deps([], probe))).toBeNull();
    }
  });
});
