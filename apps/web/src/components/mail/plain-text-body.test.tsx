// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import { PlainTextBody } from "@/components/mail/plain-text-body";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement | null = null;

afterEach(() => {
  container?.remove();
  container = null;
});

function render(element: React.ReactElement): HTMLDivElement {
  container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  act(() => root.render(element));
  return container;
}

describe("PlainTextBody", () => {
  it("URL とメールアドレスをリンクにし、ほかの文字はそのまま出す", () => {
    const view = render(
      <PlainTextBody
        text={"詳細はhttps://example.com/aです。\n連絡: a@example.com"}
      />,
    );
    expect(view.textContent).toBe(
      "詳細はhttps://example.com/aです。\n連絡: a@example.com",
    );
    const links = [...view.querySelectorAll("a")];
    expect(links.map((a) => a.getAttribute("href"))).toEqual([
      "https://example.com/a",
      "mailto:a@example.com",
    ]);
    expect(links[0]?.getAttribute("target")).toBe("_blank");
    expect(links[0]?.getAttribute("rel")).toBe("noopener noreferrer");
    expect(links[1]?.hasAttribute("target")).toBe(false);
  });

  it("links が false のときはリンクにしない", () => {
    const view = render(
      <PlainTextBody text="https://example.com/" links={false} />,
    );
    expect(view.querySelector("a")).toBeNull();
    expect(view.textContent).toBe("https://example.com/");
  });
});
