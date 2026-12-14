"use client";

import {
  type DefaultReminder,
  MAX_DEFAULT_NOTIFICATIONS,
} from "@orbit/core/calendar-notifications";
import { cn } from "cn";
import { PlusIcon, XIcon } from "lucide-react";
import { useRef, useState } from "react";
import { SimpleSelect } from "@/components/calendar/simple-select";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  ALL_DAY_MAX_DAYS,
  allDayReminderParts,
  allDayReminderValue,
  nextReminderMinutes,
  parseTimeInput,
  REMINDER_UNITS,
  type ReminderUnit,
  timedReminderComponents,
  timedReminderMaxAmount,
  timedReminderParts,
  timedReminderValue,
  timeInputValue,
} from "@/lib/calendar/notification-settings";

/**
 * 予定の通知の 1 行を自由に決める入力 (段取り 9)。
 * - 終日の予定: 「当日 / 前日 / [N] 日前」+ 時刻 (値は開始日の 0:00 の何分前。負は当日)
 * - 時刻のある予定: 「[N] [分 / 時間 / 日 / 週] 前」(値は開始の何分前。0 は予定の開始時)
 * 既定の通知 (設定・カレンダーごと) は DefaultReminderRows で、行ごとに有効・無効を切り替えられる。
 */

/**
 * 行の key。行を消すと後ろの行の入力の状態 (入力中の数・単位) がずれないよう、行ごとに番号を持つ。
 * 足すときは add、消すときは remove を、値を変える前に呼ぶ。数が外から変わったら合わせる。
 */
export function useRowKeys(length: number) {
  const keys = useRef<number[]>([]);
  const next = useRef(0);
  while (keys.current.length < length) keys.current.push(next.current++);
  if (keys.current.length > length) keys.current.length = length;
  return {
    keys: keys.current,
    remove: (index: number) => {
      keys.current.splice(index, 1);
    },
  };
}

/**
 * 数の入力。入力中の文字はそのまま出し、確定 (フォーカスを外す・Enter) したときに範囲に丸めて
 * 知らせる (打つたびに保存しない)。空や数でなければ元の値に戻す。
 */
function AmountInput({
  value,
  min,
  max,
  label,
  disabled,
  onCommit,
}: {
  value: number;
  min: number;
  max: number;
  label: string;
  disabled?: boolean;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    setDraft(null);
    const parsed = Number(draft);
    if (draft.trim() === "" || !Number.isFinite(parsed)) return;
    const next = Math.min(max, Math.max(min, Math.round(parsed)));
    if (next !== value) onCommit(next);
  };
  return (
    <Input
      type="number"
      inputMode="numeric"
      aria-label={label}
      min={min}
      max={max}
      step={1}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
      className="h-8 w-16 px-2 text-right tabular-nums"
    />
  );
}

/** 時刻のある予定の通知 1 つ: 「[N] [分 / 時間 / 日 / 週] 前」。 */
export function TimedReminderInput({
  minutes,
  disabled,
  onChange,
}: {
  minutes: number;
  disabled?: boolean;
  onChange: (minutes: number) => void;
}) {
  // 値は常に割り切れる最大の単位に揃える (60 分は 1 時間)。0 だけは選んだ単位を保つ。
  const [zeroUnit, setZeroUnit] = useState<ReminderUnit>("minute");
  const parts = timedReminderParts(
    minutes,
    minutes === 0 ? zeroUnit : undefined,
  );
  const components = timedReminderComponents(minutes);
  // 90 分のように 1 つの単位で表せない値は、「1 時間 30 分 前」のように単位ごとの入力に分ける。
  // どれかを 0 にすれば消え、1 つになれば数 + 単位の選択に戻る。
  if (components.length > 1) {
    return (
      <div
        className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
        data-timed-reminder
        data-compound
      >
        {components.map(({ unit, amount }) => {
          const item = REMINDER_UNITS.find((entry) => entry.value === unit);
          const label = unit === "week" ? "週間" : item?.label;
          return (
            <span key={unit} className="flex items-center gap-1.5">
              <AmountInput
                label={`通知の時間 (${label})`}
                value={amount}
                min={0}
                max={timedReminderMaxAmount(unit)}
                disabled={disabled}
                onCommit={(next) =>
                  onChange(
                    Math.min(
                      Math.max(
                        0,
                        minutes + (next - amount) * (item?.minutes ?? 1),
                      ),
                      timedReminderMaxAmount("minute"),
                    ),
                  )
                }
              />
              <span>{label}</span>
            </span>
          );
        })}
        <span>前</span>
      </div>
    );
  }
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
      data-timed-reminder
    >
      <AmountInput
        label="通知の時間"
        value={parts.amount}
        min={0}
        max={timedReminderMaxAmount(parts.unit)}
        disabled={disabled}
        onCommit={(amount) => onChange(timedReminderValue(amount, parts.unit))}
      />
      <SimpleSelect
        label="通知の単位"
        value={parts.unit}
        disabled={disabled}
        options={REMINDER_UNITS.map((item) => ({
          value: item.value,
          label: item.label,
        }))}
        onChange={(value) => {
          const next = value as ReminderUnit;
          setZeroUnit(next);
          const amount = Math.min(parts.amount, timedReminderMaxAmount(next));
          onChange(timedReminderValue(amount, next));
        }}
        className="h-8"
      />
      <span className={cn(minutes === 0 && "text-muted-foreground")}>
        {minutes === 0 ? "前 (予定の開始時)" : "前"}
      </span>
    </div>
  );
}

/**
 * 終日の予定の通知 1 つ: 「当日 / 前日 / [N] 日前」と「何時何分」。
 * allowSameDay が false (古いサーバー) なら、負の分になる「当日」は選べない。
 */
export function AllDayReminderInput({
  minutes,
  allowSameDay = true,
  disabled,
  onChange,
}: {
  minutes: number;
  allowSameDay?: boolean;
  disabled?: boolean;
  onChange: (minutes: number) => void;
}) {
  const parts = allDayReminderParts(minutes);
  const days = parts.daysBefore;
  const mode = days === 0 ? "0" : days === 1 ? "1" : "n";
  const change = (next: Partial<typeof parts>) => {
    let value = allDayReminderValue({ ...parts, ...next });
    // 当日を選べないときは、当日 0:00 (0 分) より後にしない。
    if (!allowSameDay && value < 0) value = 0;
    onChange(value);
  };
  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm"
      data-all-day-reminder
    >
      <SimpleSelect
        label="通知の日"
        value={mode}
        disabled={disabled}
        options={[
          ...(allowSameDay || mode === "0"
            ? [{ value: "0", label: "当日" }]
            : []),
          { value: "1", label: "前日" },
          { value: "n", label: "日数を指定" },
        ]}
        onChange={(value) =>
          change({
            daysBefore: value === "n" ? Math.max(2, days) : Number(value),
          })
        }
        className="h-8"
      />
      {mode === "n" && (
        <>
          <AmountInput
            label="何日前"
            value={days}
            min={2}
            max={ALL_DAY_MAX_DAYS}
            disabled={disabled}
            onCommit={(daysBefore) => change({ daysBefore })}
          />
          <span>日前</span>
        </>
      )}
      <Input
        type="time"
        aria-label="通知の時刻"
        step={60}
        disabled={disabled}
        value={timeInputValue(parts)}
        onChange={(event) => {
          const next = parseTimeInput(event.target.value);
          if (next !== null) change(next);
        }}
        className="h-8 w-auto tabular-nums"
      />
    </div>
  );
}

/** 予定の種類に合わせた通知 1 つの入力。 */
export function ReminderValueInput({
  allDay,
  minutes,
  allowSameDay,
  disabled,
  onChange,
}: {
  allDay: boolean;
  minutes: number;
  allowSameDay?: boolean;
  disabled?: boolean;
  onChange: (minutes: number) => void;
}) {
  return allDay ? (
    <AllDayReminderInput
      minutes={minutes}
      allowSameDay={allowSameDay}
      disabled={disabled}
      onChange={onChange}
    />
  ) : (
    <TimedReminderInput
      minutes={minutes}
      disabled={disabled}
      onChange={onChange}
    />
  );
}

/**
 * 既定の通知の行の一覧 (設定の「予定の通知」とカレンダーごとの「既定の通知」)。枠の中に行を並べ、
 * 「通知を追加」で 1 行足す。各行に有効・無効のスイッチと削除のボタンがある。無効にした行は
 * 残すが鳴らさない。行が無ければ「通知しません」と出す。
 */
export function DefaultReminderRows({
  allDay,
  rows,
  label,
  disabled,
  onChange,
}: {
  allDay: boolean;
  rows: readonly DefaultReminder[];
  /** 読み上げの名前 (「終日の予定の既定の通知」など)。 */
  label: string;
  disabled?: boolean;
  onChange: (rows: DefaultReminder[]) => void;
}) {
  const { keys, remove } = useRowKeys(rows.length);
  const update = (index: number, patch: Partial<DefaultReminder>) =>
    onChange(
      rows.map((row, i) => (i === index ? { ...row, ...patch } : { ...row })),
    );
  const full = rows.length >= MAX_DEFAULT_NOTIFICATIONS;
  return (
    // biome-ignore lint/a11y/useSemanticElements: 行の一覧をまとめる枠 (fieldset の見た目にしない)
    <div
      role="group"
      aria-label={label}
      className="flex flex-col rounded-lg border bg-background"
      data-reminder-rows={allDay ? "all-day" : "timed"}
    >
      {rows.length === 0 ? (
        <p className="px-3 py-2.5 text-muted-foreground text-sm">
          通知しません
        </p>
      ) : (
        <ul className="flex flex-col divide-y">
          {rows.map((row, index) => (
            <li
              key={keys[index]}
              className="flex items-center gap-2 py-2 pr-1.5 pl-3"
              data-reminder-row
              data-enabled={row.enabled ? "true" : "false"}
            >
              <div
                className={cn(
                  "min-w-0 flex-1 transition-opacity",
                  !row.enabled && "opacity-50",
                )}
              >
                <ReminderValueInput
                  allDay={allDay}
                  minutes={row.minutes}
                  disabled={disabled}
                  onChange={(minutes) => update(index, { minutes })}
                />
              </div>
              <Switch
                aria-label="この通知を有効にする"
                checked={row.enabled}
                disabled={disabled}
                onCheckedChange={(enabled) => update(index, { enabled })}
              />
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                aria-label="通知を削除"
                disabled={disabled}
                onClick={() => {
                  remove(index);
                  onChange(rows.filter((_, i) => i !== index));
                }}
              >
                <XIcon />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex items-center gap-2 border-t px-1.5 py-1.5">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="text-muted-foreground"
          disabled={disabled || full}
          onClick={() =>
            onChange([
              ...rows.map((row) => ({ ...row })),
              {
                minutes: nextReminderMinutes(
                  rows.map((row) => row.minutes),
                  allDay,
                ),
                enabled: true,
              },
            ])
          }
        >
          <PlusIcon />
          通知を追加
        </Button>
        {full && (
          <span className="text-muted-foreground text-xs">
            {MAX_DEFAULT_NOTIFICATIONS} 件まで
          </span>
        )}
      </div>
    </div>
  );
}
