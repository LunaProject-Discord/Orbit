// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  attachTextMenu,
  describeTextMenuTarget,
  googleSearchUrl,
  LINKS_OFF_ATTRIBUTE,
  searchQuery,
  selectionLink,
  setTextMenuOpener,
  textMenuItems,
} from "@/lib/desktop/text-menu";

const noLink = () => null;

afterEach(() => {
  document.body.innerHTML = "";
  document.getSelection()?.removeAllRanges();
  setTextMenuOpener(null);
});

function selectText(node: Node) {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

describe("describeTextMenuTarget / textMenuItems", () => {
  it("何も選んでいない文字の上では、何も出さない", () => {
    document.body.innerHTML = "<p>本文</p>";
    const target = describeTextMenuTarget(
      document.querySelector("p"),
      document,
      noLink,
    );
    expect(textMenuItems(target)).toEqual([]);
  });

  it("文字を選んでいれば、コピーを出す (文字そのものを右クリックしても同じ)", () => {
    document.body.innerHTML = "<p>選んだ文字</p>";
    const p = document.querySelector("p") as HTMLElement;
    selectText(p);
    const target = describeTextMenuTarget(
      p.firstChild as Text,
      document,
      noLink,
    );
    expect(target.selectedText).toBe("選んだ文字");
    expect(textMenuItems(target)).toEqual(["copy", "searchWeb"]);
  });

  it("入力欄では、編集の項目を出し、選んでいた範囲を覚える", () => {
    document.body.innerHTML = '<input type="text" value="abcdef" />';
    const input = document.querySelector("input") as HTMLInputElement;
    input.setSelectionRange(1, 4);
    const target = describeTextMenuTarget(input, document, noLink);
    expect(target.selectedText).toBe("bcd");
    expect(target.editable?.range).toEqual({ start: 1, end: 4 });
    expect(textMenuItems(target)).toEqual([
      "undo",
      "redo",
      null,
      "cut",
      "copy",
      "paste",
      null,
      "selectAll",
      null,
      "searchWeb",
      null,
      "emoji",
    ]);
  });

  it("読み取り専用の欄では、コピーとすべて選択だけ", () => {
    document.body.innerHTML = "<textarea readonly>abc</textarea>";
    const target = describeTextMenuTarget(
      document.querySelector("textarea"),
      document,
      noLink,
    );
    expect(textMenuItems(target)).toEqual(["copy", null, "selectAll"]);
  });

  it("パスワードの欄の文字はコピーさせない", () => {
    document.body.innerHTML = '<input type="password" value="secret" />';
    const input = document.querySelector("input") as HTMLInputElement;
    input.setSelectionRange(0, 6);
    const target = describeTextMenuTarget(input, document, noLink);
    expect(target.selectedText).toBe("");
  });

  it("チェックボックスなどは入力欄として扱わない", () => {
    document.body.innerHTML = '<input type="checkbox" />';
    const target = describeTextMenuTarget(
      document.querySelector("input"),
      document,
      noLink,
    );
    expect(target.editable).toBeNull();
    expect(textMenuItems(target)).toEqual([]);
  });

  it("contenteditable の中は入力欄として扱う", () => {
    document.body.innerHTML =
      '<div contenteditable="true"><p><b>太字</b></p></div>';
    const target = describeTextMenuTarget(
      document.querySelector("b"),
      document,
      noLink,
    );
    expect(target.editable?.element).toBe(
      document.querySelector("[contenteditable]"),
    );
  });

  it("リンクの上では、開く・アドレスをコピーを出す", () => {
    document.body.innerHTML = '<a href="https://example.com/">リンク</a>';
    const target = describeTextMenuTarget(
      document.querySelector("a"),
      document,
      () => "https://example.com/",
    );
    expect(textMenuItems(target)).toEqual(["openLink", "copyLink"]);
  });

  it("リンクの文字を選んで右クリックしたら、開く・コピーを出し、検索は出さない", () => {
    document.body.innerHTML = '<a href="https://example.com/">リンク</a>';
    const a = document.querySelector("a") as HTMLElement;
    selectText(a);
    const target = describeTextMenuTarget(
      a,
      document,
      () => "https://example.com/",
    );
    expect(textMenuItems(target)).toEqual([
      "openLink",
      "copyLink",
      null,
      "copy",
    ]);
  });

  it("入力欄で URL だけを選んでいるときは、検索を出さない", () => {
    document.body.innerHTML =
      '<input type="text" value="see https://example.com/" />';
    const input = document.querySelector("input") as HTMLInputElement;
    input.setSelectionRange(4, 24);
    const target = describeTextMenuTarget(input, document, noLink);
    expect(target.selectedText).toBe("https://example.com/");
    expect(textMenuItems(target)).not.toContain("searchWeb");
  });

  it("空白だけを選んでいるときは、検索を出さない", () => {
    document.body.innerHTML = "<p>  </p>";
    const p = document.querySelector("p") as HTMLElement;
    selectText(p);
    const target = describeTextMenuTarget(p, document, noLink);
    expect(textMenuItems(target)).toEqual(["copy"]);
  });

  it("選んだ文字が URL だけなら、リンクとして開けるようにする", () => {
    document.body.innerHTML = "<p> www.example.com/a </p>";
    const p = document.querySelector("p") as HTMLElement;
    selectText(p);
    const urlOf = vi.fn((href: string) => href);
    const target = describeTextMenuTarget(p, document, noLink, urlOf);
    expect(urlOf).toHaveBeenCalledWith("https://www.example.com/a");
    expect(target.linkUrl).toBe("https://www.example.com/a");
    expect(textMenuItems(target)).toEqual([
      "openLink",
      "copyLink",
      null,
      "copy",
    ]);
  });

  it("urlOf が開かないとしたものや、urlOf が無いときは、選んだ URL をリンクにしない", () => {
    document.body.innerHTML = "<p>https://example.com/</p>";
    const p = document.querySelector("p") as HTMLElement;
    selectText(p);
    expect(describeTextMenuTarget(p, document, noLink).linkUrl).toBeNull();
    expect(
      describeTextMenuTarget(p, document, noLink, () => null).linkUrl,
    ).toBeNull();
  });

  it("リンクを無効にしている範囲 (迷惑メール) では、選んだ URL を開かない", () => {
    document.body.innerHTML = `<div ${LINKS_OFF_ATTRIBUTE}><p>https://example.com/</p></div>`;
    const p = document.querySelector("p") as HTMLElement;
    selectText(p);
    const target = describeTextMenuTarget(p, document, noLink, (href) => href);
    expect(target.linkUrl).toBeNull();
    expect(textMenuItems(target)).toEqual(["copy"]);
  });
});

describe("selectionLink", () => {
  it("URL かメールアドレスだけを選んだときにリンク先を返す", () => {
    expect(selectionLink("https://example.com/a?b=1")).toBe(
      "https://example.com/a?b=1",
    );
    expect(selectionLink(" user@example.com\n")).toBe(
      "mailto:user@example.com",
    );
    expect(selectionLink("https://example.com/.")).toBeNull();
    expect(selectionLink("詳しくは https://example.com/ を")).toBeNull();
    expect(selectionLink("https://a.example/ https://b.example/")).toBeNull();
    expect(selectionLink("ただの文字")).toBeNull();
  });
});

describe("googleSearchUrl", () => {
  it("空白をまとめて検索の URL にする", () => {
    expect(searchQuery("  Orbit\n  メール ")).toBe("Orbit メール");
    expect(googleSearchUrl("Orbit メール&予定")).toBe(
      "https://www.google.com/search?q=Orbit%20%E3%83%A1%E3%83%BC%E3%83%AB%26%E4%BA%88%E5%AE%9A",
    );
  });

  it("長い文字は 500 文字で切る", () => {
    expect(Array.from(searchQuery("あ".repeat(600)))).toHaveLength(500);
  });
});

describe("attachTextMenu", () => {
  function rightClick(target: Element) {
    const event = new MouseEvent("contextmenu", {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 20,
    });
    target.dispatchEvent(event);
    return event;
  }

  it("標準のメニューを止め、出す項目があればメニューを開く", () => {
    document.body.innerHTML = "<p>文字</p><input type='text' />";
    const open = vi.fn();
    setTextMenuOpener(open);
    const detach = attachTextMenu(document, noLink);

    const plain = rightClick(document.querySelector("p") as Element);
    expect(plain.defaultPrevented).toBe(true);
    expect(open).not.toHaveBeenCalled();

    rightClick(document.querySelector("input") as Element);
    expect(open).toHaveBeenCalledWith(expect.anything(), 10, 20);
    detach();
  });

  it("ほかのメニューが受け取った右クリックには何もしない", () => {
    document.body.innerHTML = "<input type='text' />";
    const input = document.querySelector("input") as HTMLInputElement;
    input.addEventListener("contextmenu", (event) => event.preventDefault());
    const open = vi.fn();
    setTextMenuOpener(open);
    const detach = attachTextMenu(document, noLink);
    rightClick(input);
    expect(open).not.toHaveBeenCalled();
    detach();
  });
});
