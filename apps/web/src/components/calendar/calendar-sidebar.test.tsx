// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Temporal } from "temporal-polyfill";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CalendarSidebar } from "@/components/calendar/calendar-sidebar";
import type { Calendar } from "@/lib/calendar/api";
import { calendar } from "@/lib/calendar/offline/test-support";

const api = vi.hoisted(() => ({ updateCalendar: vi.fn() }));

vi.mock("@/lib/calendar/api", async (original) => ({
  ...(await original<typeof import("@/lib/calendar/api")>()),
  updateCalendar: api.updateCalendar,
}));

describe("サイドバーのカレンダーごとの通知", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    api.updateCalendar.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(calendars: Calendar[]) {
    const today = Temporal.PlainDate.from("2026-11-27");
    act(() =>
      root.render(
        <CalendarSidebar
          user={{ id: "u1", email: "aoi@example.com", name: "あおい" }}
          groups={[
            {
              key: "orbit",
              name: "Orbit",
              sub: null,
              error: null,
              calendars,
            },
          ]}
          colorOf={() => "#4f46e5"}
          today={today}
          selected={today}
          selectedRange={{ from: today, to: today }}
          dots={new Map()}
          canCreate
          onSelectDate={() => {}}
          onCreateEvent={() => {}}
          onToggleCalendar={() => {}}
          onShowOnly={() => {}}
          onShowOnlyGroup={() => {}}
          onSetVisible={() => {}}
          onAddCalendar={() => {}}
          onAddAccount={() => {}}
          onRefreshCalendar={() => {}}
          onRemoveCalendar={() => {}}
          onOpenSettings={() => {}}
          onToggleSidebar={null}
        />,
      ),
    );
  }

  const openMenu = async (name: string) => {
    const trigger = document.body.querySelector<HTMLElement>(
      `[aria-label="「${name}」のメニュー"]`,
    );
    await act(async () => {
      trigger?.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
      trigger?.click();
    });
  };
  const item = (label: string) =>
    [...document.body.querySelectorAll<HTMLElement>('[role^="menuitem"]')].find(
      (element) => element.textContent?.includes(label),
    );

  it("古いサーバー (notify が無い) では、通知の項目を出さない", async () => {
    const {
      notify: _a,
      notifyDefault: _b,
      ...old
    } = calendar({
      name: "マイカレンダー",
    });
    render([old]);
    // Orbit 内のカレンダーは削除があるのでメニューは出る。
    await openMenu("マイカレンダー");
    expect(item("削除")).toBeDefined();
    expect(item("通知")).toBeUndefined();
    expect(item("既定の通知")).toBeUndefined();
  });

  it("通知を切り替えてサーバーへ保存し、オフの印を出す", async () => {
    const listed = calendar({
      name: "マイカレンダー",
      notify: true,
      notifyDefault: true,
      defaultRemindersEditable: true,
    });
    api.updateCalendar.mockImplementation(
      async (_id: string, changes: Partial<Calendar>) => ({
        ...listed,
        ...changes,
        updatedAt: "2026-11-27T10:00:00.000Z",
      }),
    );
    render([listed]);
    await openMenu("マイカレンダー");
    expect(item("既定の通知")).toBeDefined();
    const toggle = item("通知");
    expect(toggle?.getAttribute("aria-checked")).toBe("true");
    await act(async () => toggle?.click());
    expect(api.updateCalendar).toHaveBeenCalledWith(listed.id, {
      notify: false,
    });
    expect(
      document.body.querySelector('[aria-label="通知オフ"]'),
    ).not.toBeNull();
  });

  it("既定の通知を変えられないカレンダーでは出さない", async () => {
    render([
      calendar({
        name: "ホーム",
        source: "caldav",
        notify: true,
        notifyDefault: true,
        defaultRemindersEditable: false,
      }),
    ]);
    await openMenu("ホーム");
    expect(item("通知")).toBeDefined();
    expect(item("既定の通知")).toBeUndefined();
  });
});

describe("サイドバーのまとまりの見出し (メールと同じ作り)", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    window.localStorage.clear();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("名前とアドレスを 2 行に出し、印と名前を押すと開閉し、右端のボタンでそれだけ表示する", () => {
    const today = Temporal.PlainDate.from("2026-11-27");
    const shownOnly: string[][] = [];
    const setVisible: [number, boolean][] = [];
    act(() =>
      root.render(
        <CalendarSidebar
          user={{ id: "u1", email: "aoi@example.com", name: "あおい" }}
          groups={[
            {
              key: "a1",
              name: "仕事",
              sub: "aoi@work.example.co.jp · Google",
              error: null,
              calendars: [calendar({ name: "仕事の予定" })],
            },
          ]}
          colorOf={() => "#4f46e5"}
          today={today}
          selected={today}
          selectedRange={{ from: today, to: today }}
          dots={new Map()}
          canCreate
          onSelectDate={() => {}}
          onCreateEvent={() => {}}
          onToggleCalendar={() => {}}
          onShowOnly={() => {}}
          onShowOnlyGroup={(calendars) => {
            shownOnly.push(calendars.map((calendar) => calendar.name));
          }}
          onSetVisible={(calendars, visible) => {
            setVisible.push([calendars.length, visible]);
          }}
          onAddCalendar={() => {}}
          onAddAccount={() => {}}
          onRefreshCalendar={() => {}}
          onRemoveCalendar={() => {}}
          onOpenSettings={() => {}}
          onToggleSidebar={null}
        />,
      ),
    );
    const mark = container.querySelector<HTMLButtonElement>(
      '[aria-label="仕事 のカレンダーを折りたたむ"]',
    );
    expect(mark).not.toBeNull();
    const name = mark?.nextElementSibling?.querySelector(
      "button[aria-expanded]",
    ) as HTMLButtonElement;
    const lines = [...name.querySelectorAll("span.block")].map(
      (line) => line.textContent,
    );
    expect(lines).toEqual(["仕事", "aoi@work.example.co.jp · Google"]);
    const rows = () => container.querySelectorAll('[role="checkbox"]').length;
    expect(rows()).toBe(1);
    act(() => mark?.click());
    expect(rows()).toBe(0);
    expect(name.getAttribute("aria-expanded")).toBe("false");
    // 名前を押すと開閉する (「だけ表示」にはしない)。
    act(() => name.click());
    expect(rows()).toBe(1);
    expect(name.getAttribute("aria-expanded")).toBe("true");
    expect(shownOnly).toHaveLength(0);
    // ダブルクリックでは何もしない (2 回の開閉で元に戻るだけ)。
    act(() => {
      name.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(rows()).toBe(1);
    // 右端のボタンで、そのまとまりのカレンダーだけを表示する (開閉はしない)。
    const only = container.querySelector<HTMLButtonElement>(
      '[aria-label="仕事 のカレンダーだけ表示"]',
    );
    act(() => only?.click());
    expect(shownOnly).toEqual([["仕事の予定"]]);
    expect(rows()).toBe(1);
    // 小さなカレンダーの下の「すべて表示」「すべて非表示」。
    const button = (label: string) =>
      [...container.querySelectorAll("button")].find(
        (element) => element.textContent === label,
      );
    act(() => button("すべて非表示")?.click());
    expect(setVisible).toEqual([[1, false]]);
    expect(button("すべて表示")).toBeDefined();
  });

  it("折りたたんだアカウントを端末に覚え、開き直しても維持する", () => {
    const today = Temporal.PlainDate.from("2026-11-27");
    const sidebar = (
      <CalendarSidebar
        user={{ id: "u1", email: "aoi@example.com", name: "あおい" }}
        groups={[
          {
            key: "acc-1",
            name: "仕事",
            sub: "aoi@work.example.co.jp · Google",
            error: null,
            calendars: [calendar({ id: "c1", name: "予定" })],
          },
        ]}
        colorOf={() => "#4f46e5"}
        today={today}
        selected={today}
        selectedRange={{ from: today, to: today }}
        dots={new Map()}
        canCreate
        onSelectDate={() => {}}
        onCreateEvent={() => {}}
        onToggleCalendar={() => {}}
        onShowOnly={() => {}}
        onShowOnlyGroup={() => {}}
        onSetVisible={() => {}}
        onAddCalendar={() => {}}
        onAddAccount={() => {}}
        onRefreshCalendar={() => {}}
        onRemoveCalendar={() => {}}
        onOpenSettings={() => {}}
        onToggleSidebar={null}
      />
    );
    const rows = () => container.querySelectorAll('[role="checkbox"]').length;
    act(() => root.render(sidebar));
    expect(rows()).toBe(1);
    act(() =>
      container
        .querySelector<HTMLButtonElement>(
          '[aria-label="仕事 のカレンダーを折りたたむ"]',
        )
        ?.click(),
    );
    expect(rows()).toBe(0);
    expect(
      JSON.parse(
        window.localStorage.getItem("calendar.sidebar-collapsed") ?? "[]",
      ),
    ).toEqual(["acc-1"]);

    act(() => root.unmount());
    root = createRoot(container);
    act(() => root.render(sidebar));
    expect(rows()).toBe(0);
  });
});

describe("アカウントの中のカレンダーの並び替え", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    window.localStorage.clear();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render(
    key: string,
    calendars: Calendar[],
    onReorder: (calendars: readonly Calendar[], ids: string[]) => void,
  ) {
    const today = Temporal.PlainDate.from("2026-11-27");
    act(() =>
      root.render(
        <CalendarSidebar
          user={{ id: "u1", email: "aoi@example.com", name: "あおい" }}
          groups={[{ key, name: "仕事", sub: null, error: null, calendars }]}
          colorOf={() => "#4f46e5"}
          today={today}
          selected={today}
          selectedRange={{ from: today, to: today }}
          dots={new Map()}
          canCreate
          onSelectDate={() => {}}
          onCreateEvent={() => {}}
          onToggleCalendar={() => {}}
          onShowOnly={() => {}}
          onShowOnlyGroup={() => {}}
          onSetVisible={() => {}}
          onReorder={onReorder}
          onAddCalendar={() => {}}
          onAddAccount={() => {}}
          onRefreshCalendar={() => {}}
          onRemoveCalendar={() => {}}
          onOpenSettings={() => {}}
          onToggleSidebar={null}
        />,
      ),
    );
  }

  const press = (id: string, key: string) => {
    const row = container.querySelector<HTMLElement>(
      `[data-calendar-sort-id="${id}"]`,
    );
    act(() => {
      row?.dispatchEvent(
        new KeyboardEvent("keydown", { key, altKey: true, bubbles: true }),
      );
    });
  };

  it("Alt+↓ / Alt+↑ で、まとまりの中の新しい並びを渡す", () => {
    const first = calendar({ id: "c1", name: "仕事" });
    const second = calendar({ id: "c2", name: "会議" });
    const moves: string[][] = [];
    render("a1", [first, second], (_list, ids) => moves.push(ids));
    press("c1", "ArrowDown");
    press("c2", "ArrowUp");
    // 端ではそれ以上動かない。
    press("c1", "ArrowUp");
    expect(moves).toEqual([
      ["c2", "c1"],
      ["c2", "c1"],
    ]);
  });

  it("「その他」(まとめた祝日・誕生日) は並び替えない", () => {
    render("other", [calendar({ id: "c1" }), calendar({ id: "c2" })], () => {});
    expect(container.querySelector("[data-calendar-sort-id]")).toBeNull();
  });
});
