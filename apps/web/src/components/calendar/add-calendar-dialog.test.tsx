// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AddCalendarDialog } from "@/components/calendar/add-calendar-dialog";

/** React が値の変化に気づくように、ネイティブの setter で値を入れて input を起こす。 */
function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("AddCalendarDialog", () => {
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

  function render(onCreate = vi.fn(), onAddAccount = vi.fn()) {
    act(() =>
      root.render(
        <AddCalendarDialog
          open
          busy={false}
          error={null}
          onCreate={onCreate}
          onClose={() => {}}
          onAddAccount={onAddAccount}
        />,
      ),
    );
    return { onCreate, onAddAccount };
  }

  it("追加のしかたは「新しいカレンダー」と「URL で購読」の 2 つ", () => {
    render();
    const labels = [
      ...document.body.querySelectorAll<HTMLButtonElement>('[role="radio"]'),
    ].map((button) => button.textContent);
    expect(labels).toEqual(["新しいカレンダー", "URL で購読"]);
  });

  it("名前を入れると、最初の色で新しいカレンダーを作る", () => {
    const { onCreate } = render();
    const name = document.body.querySelector<HTMLInputElement>(
      'input[placeholder="例: 仕事"]',
    ) as HTMLInputElement;
    act(() => typeInto(name, "仕事"));
    act(() => (name.form as HTMLFormElement).requestSubmit());
    expect(onCreate).toHaveBeenCalledWith({
      kind: "local",
      name: "仕事",
      color: "#8b5cf6",
    });
  });

  it("アカウントのカレンダーは「アカウントを追加」へ案内する", () => {
    const { onAddAccount } = render();
    const link = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "アカウントを追加",
    );
    act(() => link?.click());
    expect(onAddAccount).toHaveBeenCalledTimes(1);
  });
});
