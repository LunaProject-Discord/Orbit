import {
  EVENT_HAS_ATTENDEES,
  EVENT_HAS_LOCATION,
  EVENT_IS_ALL_DAY,
  EVENT_IS_RECURRING,
} from "@orbit/core/event-search";
import {
  CalendarDaysIcon,
  CalendarIcon,
  ListChecksIcon,
  MapPinIcon,
  RepeatIcon,
  TagIcon,
  TextIcon,
  UsersIcon,
} from "lucide-react";
import type { CalendarGroup } from "@/lib/calendar/groups";
import { foldForSearch } from "@/lib/search-fold";
import type { FolderSuggestion } from "@/lib/search-folders";
import { canonicalKey, type SearchGrammar } from "@/lib/search-input";

/**
 * 予定の検索の書き方 (Calendar の検索欄に渡す)。解釈そのものは @orbit/core/event-search の
 * parseEventSearch (API と端末内の検索の両方) が行う。演算子の名前は予定の編集画面の言葉
 * (タイトル・場所・メモ・参加者) にそろえる。
 */

/** 正規表現のどれかに当てはまるか、を 1 つの正規表現にする。 */
function anyOf(...patterns: RegExp[]): RegExp {
  return new RegExp(
    patterns.map((pattern) => `(?:${pattern.source})`).join("|"),
    "iu",
  );
}

const CHIP_LABELS: Record<string, string> = {
  title: "タイトル",
  subject: "タイトル",
  summary: "タイトル",
  location: "場所",
  where: "場所",
  notes: "メモ",
  description: "メモ",
  body: "メモ",
  memo: "メモ",
  with: "参加者",
  attendee: "参加者",
  who: "参加者",
  calendar: "カレンダー",
  in: "カレンダー",
  cal: "カレンダー",
  is: "種類",
  has: "項目",
  after: "より後",
  since: "より後",
  before: "より前",
  until: "より前",
  during: "期間",
};

const ALIASES: Record<string, string> = {
  subject: "title",
  summary: "title",
  where: "location",
  description: "notes",
  body: "notes",
  memo: "notes",
  attendee: "with",
  who: "with",
  in: "calendar",
  cal: "calendar",
  since: "after",
  until: "before",
};

/** 別名の一覧 (正規の演算子ごと)。値の入力欄の案内に、正規の演算子の例を出すのに使う。 */
function aliasesOf(key: string): string[] {
  return Object.keys(ALIASES).filter((alias) => ALIASES[alias] === key);
}

export const calendarSearchGrammar: SearchGrammar = {
  operators: [
    { key: "title", label: "タイトル", example: "語句" },
    { key: "location", label: "場所", example: "語句" },
    { key: "notes", label: "メモ", example: "語句" },
    { key: "with", label: "参加者 (主催者を含む)", example: "名前やアドレス" },
    { key: "calendar", label: "カレンダー", example: "仕事" },
    { key: "is", label: "終日・繰り返し", example: "allday" },
    { key: "has", label: "参加者あり・場所あり", example: "attendees" },
    { key: "after", label: "この日より後", example: "2026-11-01" },
    { key: "before", label: "この日より前", example: "2026-12-01" },
    { key: "during", label: "この期間 (日・月・年)", example: "2026-11" },
  ].map((operator) => ({
    ...operator,
    exampleAliases: aliasesOf(operator.key),
  })),
  aliases: ALIASES,
  textKeys: [
    "title",
    "subject",
    "summary",
    "location",
    "where",
    "notes",
    "description",
    "body",
    "memo",
    "with",
    "attendee",
    "who",
    "calendar",
    "in",
    "cal",
  ],
  valueKeys: {
    is: {
      pattern: anyOf(EVENT_IS_ALL_DAY, EVENT_IS_RECURRING),
      options: [
        { value: "allday", label: "終日" },
        { value: "recurring", label: "繰り返し" },
      ],
    },
    has: {
      pattern: anyOf(EVENT_HAS_ATTENDEES, EVENT_HAS_LOCATION),
      options: [
        { value: "attendees", label: "参加者あり" },
        { value: "location", label: "場所あり" },
      ],
    },
  },
  dateKeys: ["after", "since", "before", "until", "during"],
  periodKeys: ["during"],
  dateTitles: {
    after: "この日より後にかかる予定を探す",
    before: "この日より前に始まる予定を探す",
    during: "この日にかかる予定を探す",
  },
  contactKeys: ["with", "attendee", "who"],
  contactTitles: { with: "参加者" },
  defaultContactKey: "with",
  nameKeys: ["calendar", "in", "cal"],
  nameTitle: "カレンダー",
  chipLabels: CHIP_LABELS,
  valueLabel: (key, value) => {
    const canonical = canonicalKey(calendarSearchGrammar, key);
    if (canonical === "is") {
      if (EVENT_IS_ALL_DAY.test(value)) return "終日";
      if (EVENT_IS_RECURRING.test(value)) return "繰り返し";
    }
    if (canonical === "has") {
      if (EVENT_HAS_ATTENDEES.test(value)) return "参加者あり";
      if (EVENT_HAS_LOCATION.test(value)) return "場所あり";
    }
    return undefined;
  },
  historyKey: "calendar.search-history.v1",
  inputLabel: "予定を検索",
  icons: {
    title: <TagIcon />,
    location: <MapPinIcon />,
    notes: <TextIcon />,
    with: <UsersIcon />,
    calendar: <CalendarDaysIcon />,
    is: <RepeatIcon />,
    has: <ListChecksIcon />,
    after: <CalendarIcon />,
    before: <CalendarIcon />,
    during: <CalendarIcon />,
  },
};

/**
 * calendar: の候補 (サイドバーと同じまとまり・並び。誕生日・祝日はまとめた「誕生日」「祝日」の
 * 1 つずつ)。同じ名前のカレンダー (アカウントごとの「カレンダー」など) は 1 つにまとめる。
 * サーバーは名前で探すので、まとめた名前を選べば、その名前のすべてのカレンダーから探す。
 * 入力した語で始まるものを先に出す。
 */
export function calendarNameSuggestions(
  groups: readonly Pick<CalendarGroup, "key" | "name" | "calendars">[],
  query: string,
  limit = 8,
): FolderSuggestion[] {
  const needle = foldForSearch(query);
  const found = new Map<
    string,
    { label: string; detail: string; count: number; order: number }
  >();
  for (const group of groups) {
    for (const calendar of group.calendars) {
      const label = calendar.name.trim();
      const key = foldForSearch(label);
      if (key === "" || (needle !== "" && !key.includes(needle))) continue;
      const entry = found.get(key);
      if (entry) {
        entry.count += 1;
        continue;
      }
      found.set(key, {
        label,
        // 「その他」(誕生日・祝日など) は、まとまりの名前を添えても分かりにくいので添えない。
        detail: group.key === "other" ? "" : group.name,
        count: 1,
        order: found.size,
      });
    }
  }
  return [...found.entries()]
    .sort(
      ([aKey, a], [bKey, b]) =>
        Number(!aKey.startsWith(needle)) - Number(!bKey.startsWith(needle)) ||
        a.order - b.order,
    )
    .slice(0, limit)
    .map(([, entry]) => ({
      label: entry.label,
      detail: entry.count > 1 ? `${entry.count} つのカレンダー` : entry.detail,
    }));
}
