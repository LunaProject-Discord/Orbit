import { describe, expect, it } from "vitest";
import {
  brandForPath,
  FAVICON_PNG_ID,
  FAVICON_SCRIPT,
  FAVICON_SVG_ID,
  faviconHref,
  type PageBrand,
} from "@/lib/favicon";

describe("brandForPath", () => {
  const cases: [string, PageBrand][] = [
    ["/", "mail"],
    ["", "mail"],
    ["/mail", "mail"],
    ["/mail/inbox/abc", "mail"],
    ["/settings/common/about", "mail"],
    ["/contacts", "mail"],
    ["/accounts/123/mailboxes/456", "mail"],
    ["/calendar", "calendar"],
    ["/calendar/", "calendar"],
    ["/calendar/month/2026-12-01", "calendar"],
    ["/calendars", "mail"],
    ["/login", "orbit"],
    ["/login/", "orbit"],
    ["/forgot-password", "orbit"],
    ["/reset-password", "orbit"],
    ["/invite", "orbit"],
    ["/signup", "orbit"],
    ["/server", "orbit"],
    ["/admin", "orbit"],
    ["/admin/setup", "orbit"],
    ["/oauth/google", "orbit"],
    ["/oauth/microsoft", "orbit"],
    ["/oauth/sso", "orbit"],
  ];

  it.each(cases)("%s は %s", (path, brand) => {
    expect(brandForPath(path)).toBe(brand);
  });

  it("FAVICON_SCRIPT も同じ規則で、PNG と SVG の link を head に入れる", () => {
    for (const [path, brand] of cases) {
      const added: Record<string, string>[] = [];
      const fakeDocument = {
        head: {
          appendChild: (element: { attributes: Record<string, string> }) => {
            added.push(element.attributes);
          },
        },
        createElement: (tag: string) => {
          expect(tag).toBe("link");
          const attributes: Record<string, string> = {};
          return {
            attributes,
            setAttribute: (name: string, value: string) => {
              attributes[name] = value;
            },
          };
        },
      };
      new Function("location", "document", FAVICON_SCRIPT)(
        { pathname: path },
        fakeDocument,
      );
      // SVG を後に置く (使えるブラウザーは SVG を選ぶ)。
      expect(added).toEqual([
        {
          id: FAVICON_PNG_ID,
          rel: "icon",
          type: "image/png",
          sizes: "48x48",
          href: faviconHref(brand, "png"),
        },
        {
          id: FAVICON_SVG_ID,
          rel: "icon",
          type: "image/svg+xml",
          href: faviconHref(brand, "svg"),
        },
      ]);
    }
  });
});
