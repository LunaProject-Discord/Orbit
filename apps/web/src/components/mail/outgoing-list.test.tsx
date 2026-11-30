// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  OutgoingList,
  outgoingKey,
  outgoingRemovable,
} from "@/components/mail/outgoing-list";
import type { OutgoingMail } from "@/lib/api";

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

function mail(id: string, patch: Partial<OutgoingMail> = {}): OutgoingMail {
  return {
    id,
    accountId: "account",
    status: "failed",
    attempts: 1,
    lastError: "接続できませんでした",
    createdAt: "2026-11-30T00:00:00.000Z",
    scheduledAt: null,
    mode: "new",
    sourceMessageId: null,
    to: [{ name: "Hanako", address: "hanako@example.com" }],
    cc: [],
    bcc: [],
    subject: `件名 ${id}`,
    text: "",
    html: null,
    attachments: [],
    ...patch,
  };
}

const outgoing = [mail("a"), mail("b")];

function render(
  selection: {
    checked?: string[];
    selecting?: boolean;
    onToggleCheck?: (key: string, range: boolean) => void;
  } | null,
) {
  act(() =>
    root.render(
      <OutgoingList
        full
        outgoing={outgoing}
        onEdit={() => {}}
        onRemove={() => {}}
        {...(selection
          ? {
              selection: {
                scrollRef: { current: null },
                checkedIds: new Set(selection.checked ?? []),
                selecting: selection.selecting ?? false,
                onToggleCheck: selection.onToggleCheck ?? (() => {}),
                onBandSelect: () => {},
                onRemoveMany: () => {},
              },
            }
          : {})}
      />,
    ),
  );
}

function click(element: Element, init: MouseEventInit = {}) {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  });
}

describe("OutgoingList", () => {
  it("ほかの一覧の上に出す帯では、選択の部品を出さない", () => {
    render(null);
    expect(container.querySelector('[role="checkbox"]')).toBeNull();
    expect(container.textContent).toContain("編集して再送信");
  });

  it("送信待ちの表示では、状態のアイコンで行を選べる", () => {
    const onToggleCheck = vi.fn();
    render({ checked: [outgoingKey("a")], onToggleCheck });
    const boxes = [...container.querySelectorAll('[role="checkbox"]')];
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    const second = boxes[1];
    if (!second) throw new Error("アイコンが無い");
    click(second, { shiftKey: true });
    expect(onToggleCheck).toHaveBeenLastCalledWith(outgoingKey("b"), true);
  });

  it("行を Ctrl を押しながら押すと選び、ボタンを押したときは選ばない", () => {
    const onToggleCheck = vi.fn();
    render({ onToggleCheck });
    const rows = container.querySelectorAll("li");
    const first = rows[0];
    if (!first) throw new Error("行が無い");
    click(first);
    expect(onToggleCheck).not.toHaveBeenCalled();
    click(first, { ctrlKey: true });
    expect(onToggleCheck).toHaveBeenLastCalledWith(outgoingKey("a"), false);
    const edit = [...first.querySelectorAll("button")].find(
      (button) => button.textContent === "編集して再送信",
    );
    if (!edit) throw new Error("ボタンが無い");
    click(edit, { ctrlKey: true });
    expect(onToggleCheck).toHaveBeenCalledTimes(1);
  });

  it("選択中は行を押すとチェックを切り替え、行ごとのボタンは出さない", () => {
    const onToggleCheck = vi.fn();
    render({ selecting: true, onToggleCheck });
    expect(container.textContent).not.toContain("編集して再送信");
    const first = container.querySelector("li");
    if (!first) throw new Error("行が無い");
    click(first);
    expect(onToggleCheck).toHaveBeenLastCalledWith(outgoingKey("a"), false);
  });
});

describe("outgoingRemovable", () => {
  it("失敗・予約・やり直し待ちは取り消せて、送信中は取り消せない", () => {
    expect(outgoingRemovable(mail("a"))).toBe(true);
    expect(
      outgoingRemovable(
        mail("a", {
          status: "pending",
          lastError: null,
          scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
        }),
      ),
    ).toBe(true);
    expect(outgoingRemovable(mail("a", { status: "pending" }))).toBe(true);
    expect(
      outgoingRemovable(mail("a", { status: "pending", lastError: null })),
    ).toBe(false);
    expect(
      outgoingRemovable(mail("a", { status: "processing", lastError: null })),
    ).toBe(false);
  });
});
