import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import { type LocalOccurrence, toLocal } from "@/lib/calendar/dates";
import { draggedLocal, sameTime } from "@/lib/calendar/drag";

const tz = "Asia/Tokyo";
const d = (value: string) => Temporal.PlainDate.from(value);

function local(fields: Record<string, unknown>): LocalOccurrence {
  const result = toLocal(
    {
      eventId: "e",
      masterId: "e",
      recurrenceId: null,
      allDay: false,
      startAt: null,
      endAt: null,
      startDate: null,
      endDate: null,
      ...fields,
    } as Parameters<typeof toLocal>[0],
    tz,
  );
  if (!result) throw new Error("invalid");
  return result;
}

/** 10:00〜11:30 (日本時間) の予定。 */
const meeting = () =>
  local({ startAt: "2026-11-27T01:00:00Z", endAt: "2026-11-27T02:30:00Z" });

const span = (value: LocalOccurrence) =>
  `${value.start.toPlainDateTime().toString().slice(0, 16)} - ${value.end
    .toPlainDateTime()
    .toString()
    .slice(0, 16)} (${value.firstDay}〜${value.lastDay})`;

describe("draggedLocal", () => {
  it("ずらした分だけ動かし、開始を 15 分刻みにそろえる", () => {
    const moved = draggedLocal(
      meeting(),
      "move",
      { day: d("2026-11-27"), minutes: 620 },
      { day: d("2026-11-27"), minutes: 687 },
      tz,
    );
    // 10:00 + 67 分 = 11:07 → 11:00、長さ 90 分のまま。
    expect(span(moved)).toBe(
      "2026-11-27T11:00 - 2026-11-27T12:30 (2026-11-27〜2026-11-27)",
    );
  });

  it("別の日の列へ動かせる", () => {
    const moved = draggedLocal(
      meeting(),
      "move",
      { day: d("2026-11-27"), minutes: 620 },
      { day: d("2026-11-29"), minutes: 500 },
      tz,
    );
    expect(span(moved)).toBe(
      "2026-11-29T08:00 - 2026-11-29T09:30 (2026-11-29〜2026-11-29)",
    );
  });

  it("夜遅くへ動かすと日をまたぐ", () => {
    const moved = draggedLocal(
      meeting(),
      "move",
      { day: d("2026-11-27"), minutes: 600 },
      { day: d("2026-11-27"), minutes: 1380 },
      tz,
    );
    expect(span(moved)).toBe(
      "2026-11-27T23:00 - 2026-11-28T00:30 (2026-11-27〜2026-11-28)",
    );
  });

  it("下の端で終了を変える (開始より 15 分は後)", () => {
    const longer = draggedLocal(
      meeting(),
      "end",
      { day: d("2026-11-27"), minutes: 690 },
      { day: d("2026-11-27"), minutes: 772 },
      tz,
    );
    expect(span(longer)).toBe(
      "2026-11-27T10:00 - 2026-11-27T12:45 (2026-11-27〜2026-11-27)",
    );
    const shortest = draggedLocal(
      meeting(),
      "end",
      { day: d("2026-11-27"), minutes: 690 },
      { day: d("2026-11-27"), minutes: 300 },
      tz,
    );
    expect(span(shortest)).toBe(
      "2026-11-27T10:00 - 2026-11-27T10:15 (2026-11-27〜2026-11-27)",
    );
  });

  it("終了を 24 時ちょうどにすると、最後の日はその日のまま", () => {
    const late = draggedLocal(
      meeting(),
      "end",
      { day: d("2026-11-27"), minutes: 690 },
      { day: d("2026-11-27"), minutes: 1440 },
      tz,
    );
    expect(span(late)).toBe(
      "2026-11-27T10:00 - 2026-11-28T00:00 (2026-11-27〜2026-11-27)",
    );
  });

  it("上の端で開始を変える (終了より 15 分は前)", () => {
    const earlier = draggedLocal(
      meeting(),
      "start",
      { day: d("2026-11-27"), minutes: 600 },
      { day: d("2026-11-27"), minutes: 548 },
      tz,
    );
    expect(span(earlier)).toBe(
      "2026-11-27T09:15 - 2026-11-27T11:30 (2026-11-27〜2026-11-27)",
    );
    const latest = draggedLocal(
      meeting(),
      "start",
      { day: d("2026-11-27"), minutes: 600 },
      { day: d("2026-11-27"), minutes: 900 },
      tz,
    );
    expect(span(latest)).toBe(
      "2026-11-27T11:15 - 2026-11-27T11:30 (2026-11-27〜2026-11-27)",
    );
  });

  it("月の表示では日だけを動かし、時刻はそのまま", () => {
    const moved = draggedLocal(
      meeting(),
      "move",
      { day: d("2026-11-27"), minutes: null },
      { day: d("2026-12-02"), minutes: null },
      tz,
    );
    expect(span(moved)).toBe(
      "2026-12-02T10:00 - 2026-12-02T11:30 (2026-12-02〜2026-12-02)",
    );
  });

  it("終日の予定は日だけを動かす (時間の格子の上でも)", () => {
    const trip = local({
      allDay: true,
      startDate: "2026-11-27",
      endDate: "2026-11-30",
    });
    const moved = draggedLocal(
      trip,
      "move",
      { day: d("2026-11-28"), minutes: null },
      { day: d("2026-11-30"), minutes: 600 },
      tz,
    );
    expect(moved.allDay).toBe(true);
    expect([moved.firstDay.toString(), moved.lastDay.toString()]).toEqual([
      "2026-11-29",
      "2026-12-01",
    ]);
    // 終日の予定は端をずらさない。
    expect(
      sameTime(
        draggedLocal(
          trip,
          "end",
          { day: d("2026-11-28"), minutes: 0 },
          { day: d("2026-12-03"), minutes: 0 },
          tz,
        ),
        trip,
      ),
    ).toBe(true);
  });

  it("動かさなければ同じ日時", () => {
    const same = draggedLocal(
      meeting(),
      "move",
      { day: d("2026-11-27"), minutes: 610 },
      { day: d("2026-11-27"), minutes: 614 },
      tz,
    );
    expect(sameTime(same, meeting())).toBe(true);
  });
});
