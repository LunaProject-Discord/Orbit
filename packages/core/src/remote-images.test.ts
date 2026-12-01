import { describe, expect, it } from "vitest";
import {
  cleanImageSender,
  cssUrls,
  extractImageUrls,
  imageSenderMatches,
  isKnownTrackerUrl,
  isSharedMailDomain,
  normalizeImageUrl,
  srcsetUrls,
} from "./remote-images.js";

describe("normalizeImageUrl", () => {
  it("https の URL をそろえ、// は https として扱う", () => {
    expect(normalizeImageUrl(" https://Example.com/a.png ")).toBe(
      "https://example.com/a.png",
    );
    expect(normalizeImageUrl("//example.com/a.png")).toBe(
      "https://example.com/a.png",
    );
    expect(normalizeImageUrl("https://example.com/a\n.png")).toBe(
      "https://example.com/a.png",
    );
  });

  it("https でないものは扱わない", () => {
    for (const raw of [
      "",
      "a.png",
      "/a.png",
      "http://example.com/a.png",
      "data:image/png;base64,AAAA",
      "cid:logo@example.com",
      "https://",
    ]) {
      expect(normalizeImageUrl(raw)).toBeNull();
    }
  });
});

describe("extractImageUrls", () => {
  it("画像の属性と CSS の url() から取り出す", () => {
    const html = [
      '<img src="https://img.example.com/a.png?x=1&amp;y=2">',
      "<img src='//img.example.com/b.png' width=1>",
      "<img src=https://img.example.com/c.png>",
      '<img srcset="https://img.example.com/d.png 1x, https://img.example.com/e.png 2x">',
      '<td background="https://img.example.com/f.png">',
      '<div style="background:url(https://img.example.com/g.png)">',
      "<style>.x{background-image:url('https://img.example.com/h.png')}</style>",
      '<a href="https://example.com/page">リンク</a>',
      '<img src="cid:logo"><img src="data:image/gif;base64,R0lGOD">',
    ].join("");
    expect(extractImageUrls(html)).toEqual([
      "https://img.example.com/a.png?x=1&y=2",
      "https://img.example.com/b.png",
      "https://img.example.com/c.png",
      "https://img.example.com/d.png",
      "https://img.example.com/e.png",
      "https://img.example.com/f.png",
      "https://img.example.com/g.png",
      "https://img.example.com/h.png",
    ]);
  });

  it("同じ URL は 1 つにまとめ、上限で止める", () => {
    const html = '<img src="https://a.example/1.png">'.repeat(3);
    expect(extractImageUrls(html)).toEqual(["https://a.example/1.png"]);
    const many = Array.from(
      { length: 10 },
      (_, index) => `<img src="https://a.example/${index}.png">`,
    ).join("");
    expect(extractImageUrls(many, 4)).toHaveLength(4);
  });
});

describe("srcsetUrls / cssUrls", () => {
  it("srcset の URL を取り出す", () => {
    expect(
      srcsetUrls("https://a.example/1.png 1x, //a.example/2.png 2x"),
    ).toEqual(["https://a.example/1.png", "//a.example/2.png"]);
  });

  it("url() の中身を取り出す", () => {
    expect(
      cssUrls('a{background:url( "https://a.example/1.png" )}b{x:url(2.png)}'),
    ).toEqual(["https://a.example/1.png", "2.png"]);
  });
});

describe("isKnownTrackerUrl", () => {
  it("メール配信サービスの開封確認を見分ける", () => {
    for (const url of [
      "https://u123.ct.sendgrid.net/wf/open?upn=abc",
      "https://example.us1.list-manage.com/track/open.php?u=1&id=2&e=3",
      "https://abc.r.us-east-1.awstrack.me/I0/0100-000/xyz=123",
      "https://email.mg.example.com/o/eJwVzEEOgjAQAMDX0CMhu1uWHvoYpAVMW2oAoz3x",
      "https://click.e.example.com/open.aspx?ffcb10-fe8",
      "https://mail.example.com/track/open?id=1",
      "https://example.com/img/open.gif?m=1",
    ]) {
      expect(isKnownTrackerUrl(url), url).toBe(true);
    }
  });

  it("ふつうの画像は通す", () => {
    for (const url of [
      "https://img.example.com/logo.png",
      "https://example.com/o/photo.jpg",
      "https://example.com/images/opening.gif",
      "https://cdn.example.com/track/cover.jpg",
    ]) {
      expect(isKnownTrackerUrl(url), url).toBe(false);
    }
  });
});

describe("画像を常に表示する差出人", () => {
  it("アドレス単位とドメイン単位で当てる", () => {
    const senders = [
      { kind: "address", value: "news@example.com" },
      { kind: "domain", value: "shop.example" },
    ] as const;
    expect(imageSenderMatches(senders, "News@Example.com")).toBe(true);
    expect(imageSenderMatches(senders, "other@example.com")).toBe(false);
    expect(imageSenderMatches(senders, "info@shop.example")).toBe(true);
    // 下位のドメインには広げない。
    expect(imageSenderMatches(senders, "info@mail.shop.example")).toBe(false);
    expect(imageSenderMatches(senders, null)).toBe(false);
  });

  it("保存する値をそろえ、フリーメールのドメインは受け付けない", () => {
    expect(cleanImageSender("address", " News@Example.com ")).toBe(
      "news@example.com",
    );
    expect(cleanImageSender("address", "example.com")).toBeNull();
    expect(cleanImageSender("domain", "Example.com")).toBe("example.com");
    expect(cleanImageSender("domain", "gmail.com")).toBeNull();
    expect(cleanImageSender("domain", "a@example.com")).toBeNull();
    expect(isSharedMailDomain("Yahoo.co.jp")).toBe(true);
  });
});
