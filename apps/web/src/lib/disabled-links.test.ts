// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  DISABLED_LINK_ATTRIBUTE,
  disabledLinkOf,
  disableLinks,
} from "@/lib/disabled-links";

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("disableLinks", () => {
  it("リンクが無ければ、元の文字列をそのまま返す", () => {
    const html = "<p>本文 https://example.com</p>";
    expect(disableLinks(html)).toEqual({ html, disabled: 0 });
  });

  it("href を外し、元の URL を属性と title に移す", () => {
    const result = disableLinks(
      '<p><a href=" https://evil.example/login " target="_blank" ping="https://t.example" title="ログイン">ログイン</a></p>',
    );
    expect(result.disabled).toBe(1);
    const link = parse(result.html).querySelector("a");
    expect(link?.hasAttribute("href")).toBe(false);
    expect(link?.hasAttribute("target")).toBe(false);
    expect(link?.hasAttribute("ping")).toBe(false);
    expect(link?.getAttribute(DISABLED_LINK_ATTRIBUTE)).toBe(
      "https://evil.example/login",
    );
    expect(link?.getAttribute("title")).toBe("https://evil.example/login");
    expect(link?.textContent).toBe("ログイン");
  });

  it("area と mailto も無効にし、ページ内のリンクは数えずに外す", () => {
    const result = disableLinks(
      '<map><area href="https://a.example/"></map><a href="mailto:x@example.com">x</a><a href="#top">上へ</a>',
    );
    expect(result.disabled).toBe(2);
    const doc = parse(result.html);
    expect(doc.querySelectorAll("[href]")).toHaveLength(0);
    expect(doc.querySelectorAll(`[${DISABLED_LINK_ATTRIBUTE}]`)).toHaveLength(
      2,
    );
  });

  it("自動で移動する meta refresh を外す", () => {
    const result = disableLinks(
      '<meta http-equiv="Refresh" content="0;url=https://evil.example/"><p>本文</p>',
    );
    expect(result.html).not.toContain("evil.example");
    expect(result.html).toContain("本文");
  });

  it("html と body の属性と head の中身を保つ", () => {
    const result = disableLinks(
      '<html lang="ja"><head><style>a{color:red}</style></head><body bgcolor="#eee"><a href="https://a.example/">a</a></body></html>',
    );
    expect(result.html).toContain('lang="ja"');
    expect(result.html).toContain('bgcolor="#eee"');
    expect(result.html).toContain("<style>a{color:red}</style>");
  });
});

describe("disabledLinkOf", () => {
  it("押した場所を含む、無効にしたリンクの URL を返す", () => {
    const doc = parse(
      disableLinks('<a href="https://a.example/"><b>x</b></a>').html,
    );
    expect(disabledLinkOf(doc.querySelector("b"))).toBe("https://a.example/");
    expect(disabledLinkOf(doc.body)).toBeNull();
    expect(disabledLinkOf(null)).toBeNull();
  });
});
