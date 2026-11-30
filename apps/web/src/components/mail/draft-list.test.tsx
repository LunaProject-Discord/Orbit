// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DraftList } from "@/components/mail/draft-list";
import type { ServerDraft } from "@/lib/api";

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

function draft(id: string, subject: string): ServerDraft {
  return {
    id,
    accountId: "account",
    to: { list: [{ name: "Hanako", address: "hanako@example.com" }], text: "" },
    cc: { list: [], text: "" },
    bcc: { list: [], text: "" },
    subject,
    html: "",
    snippet: "本文",
    attachments: [],
    mode: "new",
    sourceMessageId: null,
    revision: 1,
    updatedAt: "2026-11-30T00:00:00.000Z",
  };
}

const drafts = [draft("a", "見積もり"), draft("b", "日程")];

function render(options: {
  checked?: string[];
  selecting?: boolean;
  onOpen?: (item: ServerDraft) => void;
  onToggleCheck?: (id: string, range: boolean) => void;
  onDiscard?: (ids: string[], skipConfirm: boolean) => void;
}) {
  act(() =>
    root.render(
      <DraftList
        scrollRef={{ current: null }}
        drafts={drafts}
        accounts={[]}
        openId={null}
        onOpen={options.onOpen ?? (() => {})}
        onDiscard={options.onDiscard ?? (() => {})}
        checkedIds={new Set(options.checked ?? [])}
        selecting={options.selecting ?? false}
        onToggleCheck={options.onToggleCheck ?? (() => {})}
      />,
    ),
  );
}

/** 行そのもの (下書きを開くボタン)。 */
function rowButton(subject: string): HTMLButtonElement {
  const button = [...container.querySelectorAll("button")].find(
    (item) =>
      item.getAttribute("role") !== "checkbox" &&
      !item.hasAttribute("aria-label") &&
      item.textContent?.includes(subject),
  );
  if (!button) throw new Error("行が無い");
  return button;
}

function click(element: Element, init: MouseEventInit = {}) {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, ...init }));
  });
}

describe("DraftList", () => {
  it("行を押すと開き、Ctrl / Shift を押しながらなら開かずに選ぶ", () => {
    const onOpen = vi.fn();
    const onToggleCheck = vi.fn();
    render({ onOpen, onToggleCheck });
    click(rowButton("見積もり"));
    expect(onOpen).toHaveBeenCalledTimes(1);
    expect(onToggleCheck).not.toHaveBeenCalled();

    click(rowButton("見積もり"), { ctrlKey: true });
    expect(onToggleCheck).toHaveBeenLastCalledWith("a", false);
    click(rowButton("日程"), { shiftKey: true });
    expect(onToggleCheck).toHaveBeenLastCalledWith("b", true);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("選択中は、行を押すと開かずにチェックを切り替える", () => {
    const onOpen = vi.fn();
    const onToggleCheck = vi.fn();
    render({ selecting: true, checked: ["a"], onOpen, onToggleCheck });
    click(rowButton("日程"));
    expect(onOpen).not.toHaveBeenCalled();
    expect(onToggleCheck).toHaveBeenLastCalledWith("b", false);
  });

  it("宛先のアイコンを押すと選択を切り替え、選んだ行はチェックマークになる", () => {
    const onToggleCheck = vi.fn();
    render({ checked: ["a"], onToggleCheck });
    const boxes = [...container.querySelectorAll('[role="checkbox"]')];
    expect(boxes.map((box) => box.getAttribute("aria-checked"))).toEqual([
      "true",
      "false",
    ]);
    expect(boxes[1]?.getAttribute("aria-label")).toBe("日程 を選択");
    const second = boxes[1];
    if (!second) throw new Error("アイコンが無い");
    click(second);
    expect(onToggleCheck).toHaveBeenLastCalledWith("b", false);
  });

  it("選択中は行ごとの破棄ボタンを出さず、選択していなければ 1 件を確認なしで破棄する", () => {
    const onDiscard = vi.fn();
    render({ onDiscard });
    const discard = container.querySelector(
      '[aria-label="下書き「見積もり」を破棄"]',
    );
    if (!discard) throw new Error("破棄ボタンが無い");
    click(discard);
    expect(onDiscard).toHaveBeenLastCalledWith(["a"], true);

    render({ selecting: true, onDiscard });
    expect(
      container.querySelector('[aria-label="下書き「見積もり」を破棄"]'),
    ).toBeNull();
  });
});
