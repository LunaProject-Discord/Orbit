// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { filterTrackingImages } from "@/lib/tracking-images";

/** 結果を読み直して、要素を探しやすくする。 */
function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("filterTrackingImages", () => {
  it("外すものが無ければ、元の文字列をそのまま返す", () => {
    const html =
      '<html lang="ja"><head><style>p{color:red}</style></head><body bgcolor="#eee"><p>本文<img src="https://example.com/logo.png" width="120" height="40"></p></body></html>';
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(0);
    expect(result.html).toBe(html);
  });

  it("サーバーがリストと照合して当たった URL を外す (要素は残す)", () => {
    const html =
      '<p>本文</p><img src="https://ads.example.net/pixel?id=1" srcset="https://ads.example.net/pixel?id=1 1x" alt="広告"><img src="https://example.com/photo.jpg">';
    const result = filterTrackingImages(html, [
      "https://ads.example.net/pixel?id=1",
    ]);
    expect(result.removed).toBe(1);
    const images = parse(result.html).querySelectorAll("img");
    expect(images).toHaveLength(2);
    expect(images[0]?.hasAttribute("src")).toBe(false);
    expect(images[0]?.hasAttribute("srcset")).toBe(false);
    expect(images[0]?.getAttribute("alt")).toBe("広告");
    expect(images[1]?.getAttribute("src")).toBe(
      "https://example.com/photo.jpg",
    );
  });

  it("URL は normalizeImageUrl の形にそろえて比べる (//host、文字参照)", () => {
    const html =
      '<img src="//ads.example.net/p?a=1&amp;b=2"><img src="https://EXAMPLE.com/x.png">';
    const result = filterTrackingImages(html, [
      "https://ads.example.net/p?a=1&b=2",
    ]);
    expect(result.removed).toBe(1);
  });

  it("メール配信サービスの開封確認の URL を外す", () => {
    const html =
      '<img src="https://u123.ct.sendgrid.net/wf/open?upn=abc" width="600"><img src="https://example.com/banner.png">';
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(1);
    expect(parse(result.html).querySelector("img")?.hasAttribute("src")).toBe(
      false,
    );
  });

  it("srcset の中の URL も見る", () => {
    const html =
      '<img src="https://example.com/a.png" srcset="https://example.com/a.png 1x, https://u1.ct.sendgrid.net/wf/open?upn=x 2x">';
    expect(filterTrackingImages(html).removed).toBe(1);
  });

  it.each([
    ['width="1" height="1"', true],
    ['width="3" height="2"', true],
    ['width="0" height="0"', true],
    ['width="1"', true],
    ['height="1px"', true],
    ['style="width:1px;height:1px"', true],
    ['style="width: 2px; height: 3px !important"', true],
    // inline style は属性より優先する。
    ['width="1" height="1" style="width:300px;height:200px"', false],
    ['width="100%" height="1"', false],
    ['style="width:100%;height:1px"', false],
    ['width="4" height="4"', false],
    ['width="2"', false],
    ['width="600" height="1"', false],
    ["", false],
  ])("形で判定する: %s → %s", (attributes, removed) => {
    const html = `<p><img src="https://example.com/i.gif" ${attributes}></p>`;
    expect(filterTrackingImages(html).removed).toBe(removed ? 1 : 0);
  });

  it.each([
    ["<img hidden>", true],
    ['<img style="display:none">', true],
    ['<img style="visibility: hidden">', true],
    ['<img style="opacity:0">', true],
    ['<img style="opacity:0.5">', false],
    ['<div style="display:none"><span><img></span></div>', true],
    ["<div hidden><img></div>", true],
    [
      '<div style="display:none"><div><div><div><div><img></div></div></div></div></div>',
      false,
    ],
  ])("見えないようにした画像を外す: %s → %s", (markup, removed) => {
    const html = markup.replace(
      "<img",
      '<img src="https://example.com/i.gif" width="200" height="100"',
    );
    expect(filterTrackingImages(html).removed).toBe(removed ? 1 : 0);
  });

  it("メール側のスタイルで見せうる要素 (スマホ向けの部分など) は、見えないものと決めない", () => {
    const html =
      '<style>@media (max-width:600px){.mobile{display:block !important}}</style><div class="mobile" style="display:none"><img src="https://example.com/m.png" width="300"></div>';
    expect(filterTrackingImages(html).removed).toBe(0);
  });

  it("埋め込み画像 (cid:) や data: の画像は、形で外さない", () => {
    const html =
      '<img src="cid:logo@example" width="1" height="1"><img src="data:image/gif;base64,R0lGOD" width="1" height="1">';
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(0);
    expect(result.html).toBe(html);
  });

  it("書き換えるときも、埋め込み画像 (cid:) の参照は残す", () => {
    const html =
      '<img src="cid:logo@example"><img src="https://example.com/t.gif" width="1" height="1">';
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(1);
    expect(result.html).toContain('src="cid:logo@example"');
  });

  it("input type=image も形で判定する", () => {
    const html =
      '<input type="image" src="https://example.com/t.gif" width="1" height="1"><input type="text" value="a">';
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(1);
    expect(parse(result.html).querySelector("input")?.hasAttribute("src")).toBe(
      false,
    );
  });

  it("picture の source、background、poster、SVG の image の URL を外す", () => {
    const tracker = "https://track.example.org/o.gif";
    const html = [
      `<picture><source srcset="${tracker} 1x" media="(min-width:1px)"><img src="https://example.com/fallback.png"></picture>`,
      `<table background="${tracker}"><tr><td background="https://example.com/bg.png">表</td></tr></table>`,
      `<video poster="${tracker}"></video>`,
      `<svg><image href="${tracker}" width="10" height="10"></image><image xlink:href="https://example.com/ok.png"></image></svg>`,
    ].join("");
    const result = filterTrackingImages(html, [tracker]);
    expect(result.removed).toBe(4);
    expect(result.html).not.toContain(tracker);
    const doc = parse(result.html);
    expect(doc.querySelector("img")?.getAttribute("src")).toBe(
      "https://example.com/fallback.png",
    );
    expect(doc.querySelector("td")?.getAttribute("background")).toBe(
      "https://example.com/bg.png",
    );
    expect(result.html).toContain("https://example.com/ok.png");
  });

  it("style 属性と <style> の url() のうち、当たったものだけを空にする", () => {
    const tracker = "https://track.example.org/o.gif";
    const html = [
      `<head><style>.a{background:url('${tracker}') no-repeat}.b{background-image:url(https://example.com/b.png)}</style></head>`,
      `<body><div style="background-image: url(&quot;${tracker}&quot;), url(https://example.com/c.png); color: red">文</div></body>`,
    ].join("");
    const result = filterTrackingImages(html, [tracker]);
    expect(result.removed).toBe(2);
    expect(result.html).not.toContain(tracker);
    expect(result.html).toContain("url(https://example.com/b.png)");
    expect(result.html).toContain("url(https://example.com/c.png)");
    expect(result.html).toContain('.a{background:url("") no-repeat}');
    expect(result.html).toContain("color: red");
  });

  it("書き換えても、html と body の属性、head のスタイル、本文を落とさない", () => {
    const html = [
      '<!doctype html><html lang="ja" dir="ltr"><head><meta charset="utf-8"><title>件名</title>',
      "<style>body{font-family:serif}</style></head>",
      '<body bgcolor="#f0f0f0" style="margin:0" class="mail">',
      "<p>こんにちは &amp; さようなら</p>",
      '<img src="https://example.com/t.gif" width="1" height="1">',
      "</body></html>",
    ].join("");
    const result = filterTrackingImages(html);
    expect(result.removed).toBe(1);
    // 本文の枠と同じく <body> の中に入れたときに、属性が外側の要素に合流するか。
    const doc = parse(
      `<!doctype html><html><head></head><body>${result.html}</body></html>`,
    );
    expect(doc.documentElement.getAttribute("lang")).toBe("ja");
    expect(doc.documentElement.getAttribute("dir")).toBe("ltr");
    expect(doc.body.getAttribute("bgcolor")).toBe("#f0f0f0");
    expect(doc.body.getAttribute("style")).toBe("margin:0");
    expect(doc.body.getAttribute("class")).toBe("mail");
    expect(doc.querySelector("style")?.textContent).toBe(
      "body{font-family:serif}",
    );
    expect(doc.querySelector("p")?.textContent).toBe("こんにちは & さようなら");
    expect(doc.querySelector("img")?.hasAttribute("src")).toBe(false);
  });

  it("html や body の属性が無いときは、開始タグを足さない", () => {
    const result = filterTrackingImages(
      '<p>a</p><img src="https://example.com/t.gif" width="1" height="1">',
    );
    expect(result.html).toBe('<p>a</p><img width="1" height="1">');
  });

  it("http: や相対 URL は対象にしない (本文の枠は https の画像しか読み込まない)", () => {
    const html =
      '<img src="http://u1.ct.sendgrid.net/wf/open?upn=x"><img src="/wf/open?upn=x">';
    expect(filterTrackingImages(html).removed).toBe(0);
  });
});
