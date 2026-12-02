// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Hint } from "@/components/hint";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { TooltipProvider } from "@/components/ui/tooltip";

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

/** 中の状態が失われないこと (描き直されないこと) を確かめるための部品。 */
function Counter() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" data-counter="" onClick={() => setCount(count + 1)}>
      {count}
    </button>
  );
}

function menuContent() {
  return document.querySelector('[data-slot="context-menu-content"]');
}

describe("lazy な ContextMenu", () => {
  function render(onOpenChange = vi.fn(), onSelect = vi.fn()) {
    act(() =>
      root.render(
        <ContextMenu lazy onOpenChange={onOpenChange}>
          <ContextMenuTrigger
            render={<div data-row="" className="row" />}
            className="extra"
          >
            <Counter />
          </ContextMenuTrigger>
          <ContextMenuContent>
            <ContextMenuItem onClick={onSelect}>名前を変更…</ContextMenuItem>
          </ContextMenuContent>
        </ContextMenu>,
      ),
    );
    const row = container.querySelector<HTMLElement>("[data-row]");
    if (!row) throw new Error("受け口が描かれていません");
    return { row, onOpenChange, onSelect };
  }

  async function rightClick(target: Element) {
    let event: MouseEvent | undefined;
    await act(async () => {
      event = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        clientX: 40,
        clientY: 30,
        button: 2,
      });
      target.dispatchEvent(event);
    });
    return event as MouseEvent;
  }

  it("使う前は、受け口の要素だけを描く", () => {
    const { row } = render();
    expect(row.className).toContain("row");
    expect(row.className).toContain("extra");
    expect(row.className).toContain("select-none");
    expect(row.dataset.slot).toBe("context-menu-trigger");
    expect(menuContent()).toBeNull();
  });

  it("右クリックでメニューを用意して開く。受け口の中は描き直さない", async () => {
    const { row, onOpenChange } = render();
    const counter = row.querySelector<HTMLElement>("[data-counter]");
    act(() => counter?.click());
    expect(counter?.textContent).toBe("1");

    const event = await rightClick(row);
    // ブラウザー標準のメニューは出さない。
    expect(event.defaultPrevented).toBe(true);
    expect(menuContent()?.textContent).toContain("名前を変更…");
    expect(onOpenChange).toHaveBeenCalledWith(true, expect.anything());
    // 要素も、中の状態も、そのまま。
    expect(container.querySelector("[data-row]")).toBe(row);
    expect(row.querySelector("[data-counter]")).toBe(counter);
    expect(counter?.textContent).toBe("1");
    // 開いている間の印も、Base UI と同じに付く。
    expect(row.hasAttribute("data-popup-open")).toBe(true);
  });

  it("項目を押すと閉じ、もう一度右クリックするとまた開く", async () => {
    const { row, onSelect, onOpenChange } = render();
    await rightClick(row);
    const item = menuContent()?.querySelector<HTMLElement>('[role="menuitem"]');
    await act(async () => item?.click());
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenLastCalledWith(false, expect.anything());

    onOpenChange.mockClear();
    await rightClick(row);
    expect(onOpenChange).toHaveBeenCalledWith(true, expect.anything());
  });
});

describe("Hint", () => {
  function render(label: string | null) {
    act(() =>
      root.render(
        <TooltipProvider>
          <Hint label={label}>
            <button type="button" data-target="" className="target">
              設定
            </button>
          </Hint>
        </TooltipProvider>,
      ),
    );
    const target = container.querySelector<HTMLElement>("[data-target]");
    if (!target) throw new Error("要素が描かれていません");
    return target;
  }

  it("カーソルを合わせるまでは、要素だけを描く", () => {
    const target = render("設定を開く");
    expect(target.className).toBe("target");
    expect(target.hasAttribute("data-slot")).toBe(false);
  });

  it("カーソルを合わせたら説明を用意する。要素は描き直さない", async () => {
    const target = render("設定を開く");
    await act(async () => {
      // React の onPointerEnter は、pointerover から作られる。
      target.dispatchEvent(
        new PointerEvent("pointerover", {
          bubbles: true,
          pointerType: "mouse",
        }),
      );
    });
    expect(container.querySelector("[data-target]")).toBe(target);
    // Base UI の Trigger の属性が、描いてある要素に付く。
    expect(target.dataset.slot).toBe("tooltip-trigger");
  });

  it("label が無ければ、何も付けない", async () => {
    const target = render(null);
    await act(async () => {
      target.dispatchEvent(
        new PointerEvent("pointerover", {
          bubbles: true,
          pointerType: "mouse",
        }),
      );
    });
    expect(target.hasAttribute("data-slot")).toBe(false);
  });
});
