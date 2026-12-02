// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  MessageFindBar,
  MessageFindField,
} from "@/components/mail/message-find-bar";

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function Harness({
  variant,
  request = 0,
}: {
  variant: "bar" | "field";
  request?: number;
}) {
  const contentRef = useRef<HTMLDivElement>(null);
  return (
    <div>
      {variant === "field" ? (
        <MessageFindField
          rootRef={contentRef}
          initialText=""
          request={request}
        />
      ) : (
        <MessageFindBar
          rootRef={contentRef}
          initialText=""
          request={request}
          onClose={() => {}}
        />
      )}
      <div ref={contentRef}>
        <h1 data-find-scope="">Orbit の案内</h1>
        <p data-find-scope="">orbit と ORBIT と Orbit</p>
      </div>
    </div>
  );
}

function input(): HTMLInputElement {
  const element = container.querySelector("input");
  if (!element) throw new Error("入力欄がありません");
  return element;
}

function type(value: string) {
  const element = input();
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  act(() => {
    setter?.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function status(): string {
  return container.querySelector("output")?.textContent ?? "";
}

function caseButton(): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    'button[aria-label="大文字と小文字を区別する"]',
  );
  if (!button) throw new Error("切り替えボタンがありません");
  return button;
}

describe.each(["bar", "field"] as const)("メールの中の検索 (%s)", (variant) => {
  it("大文字と小文字を区別するかを切り替えられる", () => {
    act(() => root.render(<Harness variant={variant} />));
    type("Orbit");
    // 区別しないときは 4 件 (見出しの 1 件と本文の 3 件)。
    expect(status()).toBe("1 / 4");
    expect(caseButton().getAttribute("aria-pressed")).toBe("false");

    act(() => caseButton().click());
    expect(caseButton().getAttribute("aria-pressed")).toBe("true");
    expect(status()).toBe("1 / 2");

    // Alt+C でも切り替わる。
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "c",
          code: "KeyC",
          altKey: true,
          bubbles: true,
        }),
      );
    });
    expect(caseButton().getAttribute("aria-pressed")).toBe("false");
    expect(status()).toBe("1 / 4");

    // Enter で次へ移る。
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Enter", bubbles: true }),
      );
    });
    expect(status()).toBe("2 / 4");
  });
});

describe("MessageFindField", () => {
  it("開いたときにはフォーカスせず、request が変わるとフォーカスする", () => {
    act(() => root.render(<Harness variant="field" />));
    expect(document.activeElement).not.toBe(input());
    act(() => root.render(<Harness variant="field" request={1} />));
    expect(document.activeElement).toBe(input());
  });

  it("Esc で入力を消す", () => {
    act(() => root.render(<Harness variant="field" />));
    type("orbit");
    expect(status()).toBe("1 / 4");
    act(() => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
      );
    });
    expect(input().value).toBe("");
    expect(container.querySelector("output")).toBeNull();
  });
});
