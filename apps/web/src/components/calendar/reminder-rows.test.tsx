// @vitest-environment happy-dom
import type { DefaultReminder } from "@orbit/core/calendar-notifications";
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DefaultRemindersDialog,
  remindersOf,
  rowsOf,
} from "@/components/calendar/default-reminders-dialog";
import { DefaultReminderRows } from "@/components/calendar/reminder-rows";
import { resetCalendarNotificationSettingsForTest } from "@/lib/calendar/notification-settings";
import { calendar } from "@/lib/calendar/offline/test-support";

function typeInto(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(input),
    "value",
  )?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

const buttons = (label: string) =>
  [...document.body.querySelectorAll<HTMLButtonElement>("button")].filter(
    (button) =>
      button.textContent === label ||
      button.getAttribute("aria-label") === label,
  );

describe("既定の通知の行 (DefaultReminderRows)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let latest: DefaultReminder[] = [];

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

  function Harness({
    allDay,
    initial,
  }: {
    allDay: boolean;
    initial: DefaultReminder[];
  }) {
    const [rows, setRows] = useState(initial);
    latest = rows;
    return (
      <DefaultReminderRows
        allDay={allDay}
        rows={rows}
        label="既定の通知"
        onChange={setRows}
      />
    );
  }

  const render = (allDay: boolean, initial: DefaultReminder[]) =>
    act(() => root.render(<Harness allDay={allDay} initial={initial} />));

  it("行が無ければ「通知しません」と出し、「通知を追加」で行が増える", () => {
    render(false, []);
    expect(container.textContent).toContain("通知しません");
    act(() => buttons("通知を追加")[0]?.click());
    act(() => buttons("通知を追加")[0]?.click());
    expect(latest).toEqual([
      { minutes: 10, enabled: true },
      { minutes: 0, enabled: true },
    ]);
    expect(container.textContent).not.toContain("通知しません");
    expect(container.querySelectorAll("[data-reminder-row]")).toHaveLength(2);
  });

  it("5 行で「通知を追加」を押せなくなる", () => {
    render(
      true,
      [-540, 420, 900, 2340, 9540].map((minutes) => ({
        minutes,
        enabled: true,
      })),
    );
    expect(buttons("通知を追加")[0]?.disabled).toBe(true);
    expect(container.textContent).toContain("5 件まで");
  });

  it("スイッチで無効にした行は残し、削除で消す", () => {
    render(false, [
      { minutes: 10, enabled: true },
      { minutes: 60, enabled: true },
    ]);
    const switches = container.querySelectorAll<HTMLElement>(
      '[aria-label="この通知を有効にする"]',
    );
    act(() => switches[0]?.click());
    expect(latest).toEqual([
      { minutes: 10, enabled: false },
      { minutes: 60, enabled: true },
    ]);
    expect(
      container
        .querySelector("[data-reminder-row]")
        ?.getAttribute("data-enabled"),
    ).toBe("false");
    act(() => buttons("通知を削除")[1]?.click());
    expect(latest).toEqual([{ minutes: 10, enabled: false }]);
  });

  it("時刻のある予定は数と単位で入れ、確定したときに分にする", () => {
    render(false, [{ minutes: 120, enabled: true }]);
    const amount = container.querySelector<HTMLInputElement>(
      'input[aria-label="通知の時間"]',
    );
    if (!amount) throw new Error("amount");
    expect(amount.value).toBe("2");
    expect(
      container.querySelector('[aria-label="通知の単位"]')?.textContent,
    ).toContain("時間");
    act(() => typeInto(amount, "3"));
    // 打っている間は変えない。
    expect(latest).toEqual([{ minutes: 120, enabled: true }]);
    act(() => {
      amount.focus();
      amount.blur();
    });
    expect(latest).toEqual([{ minutes: 180, enabled: true }]);
    // 上限 (28 日 = 672 時間) を超えたら丸める。
    act(() => typeInto(amount, "1000"));
    act(() => {
      amount.focus();
      amount.blur();
    });
    expect(latest).toEqual([{ minutes: 672 * 60, enabled: true }]);
  });

  it("割り切れる最大の単位で表示する (60 分は 1 時間、1440 分は 1 日、10080 分は 1 週)", () => {
    render(false, [
      { minutes: 60, enabled: true },
      { minutes: 1440, enabled: true },
      { minutes: 10080, enabled: true },
      { minutes: 90, enabled: true },
    ]);
    const compound = [
      ...container.querySelectorAll<HTMLInputElement>("[data-compound] input"),
    ].map((input) => input.value);
    expect(compound).toEqual(["1", "30"]);
    expect(container.querySelector("[data-compound]")?.textContent).toBe(
      "時間分前",
    );
    const amounts = [
      ...container.querySelectorAll<HTMLInputElement>(
        'input[aria-label="通知の時間"]',
      ),
    ].map((input) => input.value);
    const units = [
      ...container.querySelectorAll<HTMLElement>('[aria-label="通知の単位"]'),
    ].map((element) => element.textContent?.replace("▼", "").trim());
    expect(amounts).toEqual(["1", "1", "1"]);
    expect(units).toEqual(["時間", "日", "週"]);
  });

  it("0 は「予定の開始時」", () => {
    render(false, [{ minutes: 0, enabled: true }]);
    expect(container.textContent).toContain("予定の開始時");
  });

  it("終日の予定は「当日 / 前日 / 日数を指定」と時刻で入れる", () => {
    render(true, [
      { minutes: -540, enabled: true },
      { minutes: 420, enabled: true },
      { minutes: 3 * 1440 - 8 * 60, enabled: true },
    ]);
    const days = [
      ...container.querySelectorAll<HTMLElement>('[aria-label="通知の日"]'),
    ].map((element) => element.textContent?.replace("▼", ""));
    expect(days).toEqual(["当日", "前日", "日数を指定"]);
    const dayCount = container.querySelector<HTMLInputElement>(
      'input[aria-label="何日前"]',
    );
    expect(dayCount?.value).toBe("3");
    const times = [
      ...container.querySelectorAll<HTMLInputElement>(
        'input[aria-label="通知の時刻"]',
      ),
    ];
    expect(times.map((input) => input.value)).toEqual([
      "09:00",
      "17:00",
      "08:00",
    ]);
    if (!dayCount) throw new Error("dayCount");
    act(() => typeInto(dayCount, "10"));
    act(() => {
      dayCount.focus();
      dayCount.blur();
    });
    expect(latest[2]).toEqual({ minutes: 10 * 1440 - 8 * 60, enabled: true });
    const first = times[0];
    if (!first) throw new Error("time");
    act(() => typeInto(first, "07:45"));
    expect(latest[0]).toEqual({ minutes: -(7 * 60 + 45), enabled: true });
  });
});

describe("カレンダーごとの既定の通知", () => {
  it("保存してある値と画面の行を行き来する (無効の行は enabled: false で持つ)", () => {
    expect(rowsOf(null)).toBeNull();
    expect(
      rowsOf([
        { method: "display", minutes: 10 },
        { method: "email", minutes: 60, enabled: false },
      ]),
    ).toEqual([
      { minutes: 10, enabled: true },
      { minutes: 60, enabled: false },
    ]);
    expect(
      remindersOf(
        [
          { minutes: 10, enabled: false },
          { minutes: 30, enabled: true },
        ],
        [
          { method: "email", minutes: 10 },
          { method: "email", minutes: 60 },
        ],
      ),
    ).toEqual([
      // 同じ位置で分が同じなら、もとの方法 (メール) を残す。
      { method: "email", minutes: 10, enabled: false },
      { method: "display", minutes: 30 },
    ]);
    expect(remindersOf(null, [])).toBeNull();
  });

  describe("ダイアログ", () => {
    let container: HTMLDivElement;
    let root: Root;

    beforeEach(() => {
      (
        globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
      ).IS_REACT_ACT_ENVIRONMENT = true;
      resetCalendarNotificationSettingsForTest({
        status: "ready",
        value: {
          calendarNotifications: {
            invites: true,
            changes: true,
            replies: false,
            allDayReminders: [{ minutes: -540, enabled: true }],
            timedReminders: [
              { minutes: 10, enabled: true },
              { minutes: 60, enabled: false },
            ],
            detail: "full",
          },
          timeZone: "Asia/Tokyo",
        },
      });
      container = document.createElement("div");
      document.body.append(container);
      root = createRoot(container);
    });

    afterEach(() => {
      act(() => root.unmount());
      container.remove();
      resetCalendarNotificationSettingsForTest();
    });

    it("「全体の設定に従う」を外すと全体の行から始め、変えた欄だけを保存する", () => {
      const onSave = vi.fn();
      act(() =>
        root.render(
          <DefaultRemindersDialog
            calendar={calendar({
              source: "local",
              defaultReminders: null,
              defaultAllDayReminders: null,
            })}
            busy={false}
            error={null}
            onSave={onSave}
            onClose={() => {}}
          />,
        ),
      );
      const timed = document.body.querySelector<HTMLElement>(
        '[data-default-reminders="timed"]',
      );
      if (!timed) throw new Error("timed");
      // 全体の設定は有効な行だけを出す。
      expect(timed.textContent).toContain("全体の設定に従う (10 分前)");
      expect(timed.querySelector("[data-reminder-rows]")).toBeNull();
      const inherit = timed.querySelector<HTMLInputElement>("label input");
      if (!inherit) throw new Error("inherit");
      act(() => inherit.click());
      expect(timed.querySelectorAll("[data-reminder-row]").length).toBe(2);
      act(() => {
        const add = [...timed.querySelectorAll("button")].find(
          (button) => button.textContent === "通知を追加",
        );
        add?.click();
      });
      act(() =>
        document.body
          .querySelector<HTMLButtonElement>('button[type="submit"]')
          ?.click(),
      );
      expect(onSave).toHaveBeenCalledWith({
        defaultReminders: [
          { method: "display", minutes: 10 },
          { method: "display", minutes: 60, enabled: false },
          { method: "display", minutes: 0 },
        ],
      });
    });
  });
});
