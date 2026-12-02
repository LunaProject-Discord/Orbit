import { Temporal } from "temporal-polyfill";
import { describe, expect, it } from "vitest";
import { agendaDays } from "@/components/calendar/agenda-list";

describe("agendaDays", () => {
  const from = Temporal.PlainDate.from("2026-12-02");
  const to = from.add({ days: 2 });

  it("予定の無い日は、ふだんは出さない", () => {
    expect(agendaDays([], from, to)).toEqual([]);
  });

  it("keepEmpty なら、予定の無い日も空の行で出す", () => {
    expect(
      agendaDays([], from, to, undefined, true).map((entry) => [
        entry.day.toString(),
        entry.rows.length,
      ]),
    ).toEqual([
      ["2026-12-02", 0],
      ["2026-12-03", 0],
    ]);
  });
});
