import { describe, expect, it } from "vitest";
import { linkHrefFromInput, repairHref, safeHref } from "@/lib/link-href";

describe("repairHref", () => {
  it("誤って https:// を付けた tel: / mailto: を戻す", () => {
    expect(repairHref("https://tel:+81-90-1234-5678")).toBe(
      "tel:+81-90-1234-5678",
    );
    expect(repairHref("http://mailto:a@example.com")).toBe(
      "mailto:a@example.com",
    );
    expect(repairHref("HTTPS://TEL:0312345678")).toBe("TEL:0312345678");
  });

  it("ふつうの URL はそのまま", () => {
    expect(repairHref("https://example.com/tel:1")).toBe(
      "https://example.com/tel:1",
    );
    expect(repairHref(" tel:110 ")).toBe("tel:110");
  });
});

describe("safeHref", () => {
  it("http(s) / mailto / tel だけ残す", () => {
    expect(safeHref("https://example.com")).toBe("https://example.com");
    expect(safeHref("mailto:a@example.com")).toBe("mailto:a@example.com");
    expect(safeHref("tel:+81312345678")).toBe("tel:+81312345678");
    expect(safeHref("https://tel:0312345678")).toBe("tel:0312345678");
    expect(safeHref("javascript:alert(1)")).toBeNull();
    expect(safeHref("")).toBeNull();
    expect(safeHref(null)).toBeNull();
  });
});

describe("linkHrefFromInput", () => {
  it("tel: は https:// を付けず、空白や - を除く", () => {
    expect(linkHrefFromInput("tel:03-1234-5678")).toBe("tel:0312345678");
    expect(linkHrefFromInput("tel:+81 90 1234 5678")).toBe("tel:+819012345678");
  });

  it("電話番号だけなら tel: にする", () => {
    expect(linkHrefFromInput("090-1234-5678")).toBe("tel:09012345678");
    expect(linkHrefFromInput("+81 (3) 1234-5678")).toBe("tel:+81312345678");
  });

  it("mailto: やメールアドレス", () => {
    expect(linkHrefFromInput("mailto:a@example.com")).toBe(
      "mailto:a@example.com",
    );
    expect(linkHrefFromInput("a@example.com")).toBe("mailto:a@example.com");
  });

  it("スキームの無い URL は https:// を補う", () => {
    expect(linkHrefFromInput("example.com")).toBe("https://example.com");
    expect(linkHrefFromInput("example.com:8080/a")).toBe(
      "https://example.com:8080/a",
    );
    expect(linkHrefFromInput("http://example.com")).toBe("http://example.com");
    expect(linkHrefFromInput("  ")).toBe("");
  });
});
