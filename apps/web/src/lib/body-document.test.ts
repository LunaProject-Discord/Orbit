// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import { hardenBodyDocument, isInsideLink } from "./body-document";

function parse(html: string): Document {
  return new DOMParser().parseFromString(html, "text/html");
}

describe("hardenBodyDocument", () => {
  it("文書のプロパティを置き換える name / id を外す", () => {
    const doc = parse(
      '<img name="URL"><img name="addEventListener"><form name="body"></form><img name="querySelectorAll"><object id="readyState"></object><img name="logo" id="hero"><a id="body" href="#x">x</a>',
    );
    hardenBodyDocument(doc);
    expect(doc.body.tagName).toBe("BODY");
    expect(typeof doc.addEventListener).toBe("function");
    expect(typeof doc.URL).toBe("string");
    expect(typeof doc.readyState).toBe("string");
    // 関係のない名前と、文書のプロパティにならない要素の id は残す。
    expect(doc.querySelector('img[name="logo"]')?.id).toBe("hero");
    expect(doc.querySelector("a")?.id).toBe("body");
  });

  it("リンクとフォームの target を _blank にそろえる", () => {
    const doc = parse(
      '<a target="_self" href="https://a.example/">a</a><a target="_top" href="https://b.example/">b</a><a href="https://c.example/">c</a><form target="_parent"></form>',
    );
    hardenBodyDocument(doc);
    const targets = [...doc.querySelectorAll("a, form")].map((element) =>
      element.getAttribute("target"),
    );
    expect(targets).toEqual(["_blank", "_blank", null, "_blank"]);
  });
});

describe("isInsideLink", () => {
  it("リンクの中の要素かを返す", () => {
    const doc = parse(
      '<a href="https://a.example/"><b>x</b></a><a><i>y</i></a>',
    );
    expect(isInsideLink(doc.querySelector("b"))).toBe(true);
    expect(isInsideLink(doc.querySelector("i"))).toBe(false);
    expect(isInsideLink(null)).toBe(false);
  });
});
