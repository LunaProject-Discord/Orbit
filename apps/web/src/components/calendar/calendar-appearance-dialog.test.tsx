// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  appearanceFields,
  CalendarAppearanceDialog,
} from "@/components/calendar/calendar-appearance-dialog";
import { calendar } from "@/lib/calendar/offline/test-support";

function typeInto(
  input: HTMLInputElement | HTMLTextAreaElement,
  value: string,
) {
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("appearanceFields", () => {
  it("同期するカレンダーと Orbit 内は名前と説明、購読は名前、祝日は色だけ", () => {
    expect(appearanceFields(calendar({ source: "google" }))).toEqual({
      name: true,
      description: true,
    });
    expect(appearanceFields(calendar({ source: "local" }))).toEqual({
      name: true,
      description: true,
    });
    expect(appearanceFields(calendar({ source: "ics" }))).toEqual({
      name: true,
      description: false,
    });
    expect(appearanceFields(calendar({ source: "holidays" }))).toEqual({
      name: false,
      description: false,
    });
  });
});

describe("CalendarAppearanceDialog", () => {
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

  it("変えた項目だけを渡す", () => {
    const onSave = vi.fn();
    const target = calendar({
      source: "google",
      name: "仕事",
      description: "古い説明",
      color: "#111111",
      colorCustom: false,
    });
    act(() =>
      root.render(
        <CalendarAppearanceDialog
          calendar={target}
          color="#111111"
          accountDefault={false}
          onSave={onSave}
          onClose={() => {}}
        />,
      ),
    );
    const name = document.body.querySelector<HTMLInputElement>(
      'input[maxlength="200"]',
    ) as HTMLInputElement;
    const description = document.body.querySelector(
      "textarea",
    ) as HTMLTextAreaElement;
    expect(name.value).toBe("仕事");
    act(() => typeInto(name, "仕事 (新)"));
    act(() => typeInto(description, ""));
    const save = [...document.body.querySelectorAll("button")].find(
      (button) => button.textContent === "保存",
    );
    act(() => save?.click());
    expect(onSave).toHaveBeenCalledWith(target, {
      name: "仕事 (新)",
      description: null,
    });
  });
});
