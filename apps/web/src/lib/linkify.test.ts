// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { findLinks, linkifyHtml } from "@/lib/linkify";
import { serializeForBody } from "@/lib/tracking-images";

/** 見つけたリンクの [表示する文字, リンク先] の一覧。 */
function links(text: string): [string, string][] {
  return findLinks(text).flatMap((part) =>
    part.kind === "link" ? [[part.text, part.href] as [string, string]] : [],
  );
}

describe("findLinks", () => {
  it("リンクが無ければ、文字をそのまま 1 つで返す", () => {
    expect(findLinks("こんにちは")).toEqual([
      { kind: "text", text: "こんにちは" },
    ]);
    expect(findLinks("")).toEqual([]);
  });

  it("前後の文字を残して URL を切り出す", () => {
    expect(
      findLinks("詳細は https://example.com/a?b=1#c を見てください"),
    ).toEqual([
      { kind: "text", text: "詳細は " },
      {
        kind: "link",
        text: "https://example.com/a?b=1#c",
        href: "https://example.com/a?b=1#c",
      },
      { kind: "text", text: " を見てください" },
    ]);
  });

  it("日本語のすぐ前後にある URL も拾い、日本語は含めない", () => {
    expect(links("詳細はhttps://example.com/pathをご覧ください。")).toEqual([
      ["https://example.com/path", "https://example.com/path"],
    ]);
    expect(links("URL：http://example.jp/（公式）")).toEqual([
      ["http://example.jp/", "http://example.jp/"],
    ]);
    expect(links("「https://example.com/」")).toEqual([
      ["https://example.com/", "https://example.com/"],
    ]);
  });

  it("後ろの句読点と、対応しない閉じかっこを外す", () => {
    expect(links("See https://example.com/a.")).toEqual([
      ["https://example.com/a", "https://example.com/a"],
    ]);
    expect(links("(https://example.com/a), next")).toEqual([
      ["https://example.com/a", "https://example.com/a"],
    ]);
    expect(links("(see https://en.wikipedia.org/wiki/A_(B))")).toEqual([
      [
        "https://en.wikipedia.org/wiki/A_(B)",
        "https://en.wikipedia.org/wiki/A_(B)",
      ],
    ]);
    expect(links('"https://example.com/q?x=1"!')).toEqual([
      ["https://example.com/q?x=1", "https://example.com/q?x=1"],
    ]);
    expect(links("<https://example.com/a>")).toEqual([
      ["https://example.com/a", "https://example.com/a"],
    ]);
  });

  it("www. で始まるものは https:// を補う", () => {
    expect(links("www.example.co.jp/top を開く")).toEqual([
      ["www.example.co.jp/top", "https://www.example.co.jp/top"],
    ]);
    expect(links("www. だけ")).toEqual([]);
    expect(links("www.example")).toEqual([]);
  });

  it("メールアドレスは mailto: のリンクにする", () => {
    expect(links("連絡先：info@example.co.jp まで")).toEqual([
      ["info@example.co.jp", "mailto:info@example.co.jp"],
    ]);
    expect(links("mailto:a.b+c@example.com")).toEqual([
      ["mailto:a.b+c@example.com", "mailto:a.b+c@example.com"],
    ]);
    expect(links("user@localhost")).toEqual([]);
    expect(links("@example.com")).toEqual([]);
  });

  it("URL の中のメールアドレスは、URL の一部のままにする", () => {
    expect(links("https://example.com/?to=a@example.com")).toEqual([
      [
        "https://example.com/?to=a@example.com",
        "https://example.com/?to=a@example.com",
      ],
    ]);
  });

  it("1 行に複数あっても、それぞれを拾う", () => {
    expect(
      links("A: https://a.example/ B: www.b.example C: c@c.example"),
    ).toEqual([
      ["https://a.example/", "https://a.example/"],
      ["www.b.example", "https://www.b.example"],
      ["c@c.example", "mailto:c@c.example"],
    ]);
  });

  it("英字に続く scheme や、ホスト名の無いものはリンクにしない", () => {
    expect(links("xhttps://example.com")).toEqual([]);
    expect(links("https:// で始まる")).toEqual([]);
    expect(links("javascript://example.com/%0Aalert(1)")).toEqual([]);
  });

  it("ポートや IPv6、ftp も拾う", () => {
    expect(
      links(
        "http://localhost:3000/x と http://[::1]:8080/ と ftp://ftp.example.com/f",
      ),
    ).toEqual([
      ["http://localhost:3000/x", "http://localhost:3000/x"],
      ["http://[::1]:8080/", "http://[::1]:8080/"],
      ["ftp://ftp.example.com/f", "ftp://ftp.example.com/f"],
    ]);
  });
});

describe("linkifyHtml", () => {
  /** 結果を読み直して、リンクを [文字, href] で取り出す。 */
  const anchors = (html: string) =>
    [
      ...new DOMParser()
        .parseFromString(html, "text/html")
        .querySelectorAll("a"),
    ].map((a) => [a.textContent, a.getAttribute("href")]);

  it("リンクにするものが無ければ、元の文字列をそのまま返す", () => {
    const html = '<p>本文です。<a href="https://example.com/">リンク</a></p>';
    expect(linkifyHtml(html, serializeForBody)).toBe(html);
    expect(linkifyHtml("<p>abc</p>", serializeForBody)).toBe("<p>abc</p>");
  });

  it("<a> の外の URL だけを <a> にする", () => {
    const html =
      '<html><head><style>p{color:red}</style></head><body><p>詳細はhttps://example.com/aです</p><a href="https://example.com/b">https://example.com/b</a><div>mail: x@example.com</div></body></html>';
    const result = linkifyHtml(html, serializeForBody);
    expect(anchors(result)).toEqual([
      ["https://example.com/a", "https://example.com/a"],
      ["https://example.com/b", "https://example.com/b"],
      ["x@example.com", "mailto:x@example.com"],
    ]);
    expect(result).toContain("<style>p{color:red}</style>");
    expect(result).toContain("詳細は<a");
  });

  it("スタイルやボタン、入れ子の <a> の中は書き換えない", () => {
    const html =
      '<style>/* https://example.com/s */</style><button>https://example.com/btn</button><a href="#"><span>www.example.com</span></a>';
    expect(linkifyHtml(html, serializeForBody)).toBe(html);
  });

  it("文字の中の < や & は、エスケープしたまま残す", () => {
    const result = linkifyHtml(
      "<pre>a &lt;https://example.com/?a=1&amp;b=2&gt; b</pre>",
      serializeForBody,
    );
    expect(anchors(result)).toEqual([
      ["https://example.com/?a=1&b=2", "https://example.com/?a=1&b=2"],
    ]);
    expect(result).toContain("&lt;<a");
    expect(result).toContain("</a>&gt; b");
  });
});
