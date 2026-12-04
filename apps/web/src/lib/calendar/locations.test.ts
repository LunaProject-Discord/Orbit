import { describe, expect, it } from "vitest";
import type { EventLocation } from "@/lib/calendar/api";
import { rankLocations } from "@/lib/calendar/locations";

const entry = (location: string): EventLocation => ({
  location,
  count: 1,
  lastAt: null,
  score: 1,
});

// サーバーの並び (よく使う・最近使った順)。
const locations = [
  entry("会議室B (本社 3F)"),
  entry("本社 会議室A"),
  entry("渋谷駅"),
  entry("Starbucks 渋谷店"),
  entry("ｓｈｉｂｕｙａ Office"),
];

describe("過去の場所の候補", () => {
  it("空のときは、よく使う順に上から出す", () => {
    expect(rankLocations(locations, "  ", 2).map((e) => e.location)).toEqual([
      "会議室B (本社 3F)",
      "本社 会議室A",
    ]);
  });

  it("先頭から合う → 語の先頭から合う → 途中に含まれる の順に出す", () => {
    expect(rankLocations(locations, "本社").map((e) => e.location)).toEqual([
      "本社 会議室A",
      "会議室B (本社 3F)",
    ]);
    expect(rankLocations(locations, "渋谷").map((e) => e.location)).toEqual([
      "渋谷駅",
      "Starbucks 渋谷店",
    ]);
  });

  it("全角・半角と大文字・小文字の違いを無視し、空白で区切った語はすべて合うものだけ", () => {
    expect(rankLocations(locations, "SHIBUYA").map((e) => e.location)).toEqual([
      "ｓｈｉｂｕｙａ Office",
    ]);
    expect(
      rankLocations(locations, "会議室 3F").map((e) => e.location),
    ).toEqual(["会議室B (本社 3F)"]);
  });

  it("入力と同じものは出さない", () => {
    expect(rankLocations(locations, "渋谷駅")).toEqual([]);
  });
});
