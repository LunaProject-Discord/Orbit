// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SenderSelectButton } from "@/components/mail/sender-select-button";

vi.mock("@/lib/sender-icon", () => ({ useSenderIcon: () => null }));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(checked: boolean, onToggle: (range: boolean) => void) {
  act(() =>
    root.render(
      <SenderSelectButton
        address={{ name: "Hanako", address: "hanako@example.com" }}
        check={null}
        checked={checked}
        label="件名 を選択"
        onToggle={onToggle}
      />,
    ),
  );
  const button = container.querySelector("button");
  if (!button) throw new Error("ボタンが無い");
  return button;
}

describe("SenderSelectButton", () => {
  it("選択していないときは差出人の人のアイコンを出す", () => {
    const button = render(false, () => {});
    expect(button.getAttribute("role")).toBe("checkbox");
    expect(button.getAttribute("aria-checked")).toBe("false");
    expect(button.getAttribute("aria-label")).toBe("件名 を選択");
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg.lucide-user-round")).not.toBeNull();
  });

  it("選択中は人のアイコンの代わりにチェックマークを出す", () => {
    const button = render(true, () => {});
    expect(button.getAttribute("aria-checked")).toBe("true");
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg.lucide-check")).not.toBeNull();
    expect(button.querySelector("svg.lucide-user-round")).toBeNull();
  });

  it("押すと選択を切り替え、Shift を押していれば範囲の選択として伝える", () => {
    const onToggle = vi.fn();
    const button = render(false, onToggle);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onToggle).toHaveBeenLastCalledWith(false);
    act(() => {
      button.dispatchEvent(
        new MouseEvent("click", { bubbles: true, shiftKey: true }),
      );
    });
    expect(onToggle).toHaveBeenLastCalledWith(true);
    expect(onToggle).toHaveBeenCalledTimes(2);
  });
});
