import { Temporal } from "temporal-polyfill";
import { expandOccurrences } from "./recurrence.js";
import { foldForSearch } from "./search-fold.js";

/**
 * 予定の検索欄に入力された文字列の解釈と、端末内での照合。書き方はメールの検索
 * (apps/api/src/lib/search-query.ts) にそろえてある。API (SQL にする) と Web (候補・目立たせる語・
 * 端末内の検索) の両方がここを使う。
 *
 * - 空白 (全角を含む) で区切った語は、すべてを含む予定に絞り込む (AND)。
 * - "..." で囲むと、空白を含む語句をそのまま探す。
 * - 先頭に - を付けると、その語を含まない予定に絞り込む。
 * - title: / location: / notes: を付けると、探す場所を限定する
 *   (subject: と summary: は title:、where: は location:、description: / body: / memo: は notes: と同じ)。
 * - with:佐藤 (attendee: / who: でも可) で、参加者か主催者の名前・アドレスに語を含む予定に絞り込む。
 * - calendar:仕事 (in: / cal: でも可) で、その名前のカレンダーの予定に絞り込む。
 * - is:allday (終日)、is:recurring (繰り返し)、has:attendees (参加者あり)、has:location (場所あり)。
 * - after:2026-11-01 (その日より後にかかる予定。その日は含まない)、before:2026-12-01 (その日より前に
 *   始まる予定。その日は含まない)。どちらもその日を含まないのは Discord の検索と同じ (あおいさん指定)。
 *   since:2026-11-01 はその日を含む (その日以降にかかる予定)、until: は before: と同じ。
 * - during:2026-11-10 (その日)、during:2026-11 (その月)、during:2026 (その年) にかかる予定。
 *   繰り返す予定は、その期間に回があるものだけ。
 * - 大文字の OR とかっこ (grouping) は、メールと同じく検索欄では今は使わない。
 */

export type EventSearchField = "any" | "title" | "location" | "notes";

/** 条件の葉 (語句 1 つ、状態 1 つなど)。 */
export type EventSearchLeaf =
  | { kind: "text"; field: EventSearchField; text: string; negated: boolean }
  /** 参加者か主催者の名前・アドレスに含まれる語。 */
  | { kind: "attendee"; text: string; negated: boolean }
  /** カレンダーの名前 (入力そのまま。照合は foldForSearch でそろえて完全一致)。 */
  | { kind: "calendar"; name: string; negated: boolean }
  | { kind: "allDay"; value: boolean }
  | { kind: "recurring"; value: boolean }
  /** 参加者がいるか。 */
  | { kind: "hasAttendees"; value: boolean }
  /** 場所が入っているか。 */
  | { kind: "hasLocation"; value: boolean }
  /** この日 (YYYY-MM-DD) 以降にかかる (この日より前に終わっていない)。 */
  | { kind: "since"; date: string }
  /** この日 (YYYY-MM-DD) より前に始まる。 */
  | { kind: "before"; date: string }
  /** from (YYYY-MM-DD) から to (その日は含まない) までの期間にかかる。 */
  | { kind: "during"; from: string; to: string };

/** 条件の木。and / or は子のすべて / どれか、not は子に当てはまらないもの。 */
export type EventSearchNode =
  | EventSearchLeaf
  | { kind: "and"; children: EventSearchNode[] }
  | { kind: "or"; children: EventSearchNode[] }
  | { kind: "not"; child: EventSearchNode };

export type ParsedEventSearch = {
  /** 条件の木の最上位 (すべてに当てはまる予定を探す)。 */
  nodes: EventSearchNode[];
};

/** 1 回の検索で使う語 (語句・参加者・カレンダー) の上限。超えた分は無視する。 */
export const MAX_EVENT_SEARCH_TERMS = 20;

/** 探す場所を限定する演算子 (別名を含む)。 */
const FIELD_OPERATORS: Record<string, EventSearchField> = {
  title: "title",
  subject: "title",
  summary: "title",
  location: "location",
  where: "location",
  notes: "notes",
  description: "notes",
  body: "notes",
  memo: "notes",
};
const ATTENDEE_OPERATORS = ["with", "attendee", "who"];
const CALENDAR_OPERATORS = ["calendar", "in", "cal"];

/** is: と has: の値 (Web の候補やチップの判定にも使う)。 */
export const EVENT_IS_ALL_DAY = /^(allday|all-day|終日)$/iu;
export const EVENT_IS_RECURRING = /^(recurring|repeating|繰り返し)$/iu;
export const EVENT_HAS_ATTENDEES = /^(attendees?|guests?|参加者)$/iu;
export const EVENT_HAS_LOCATION = /^(location|場所)$/iu;

type Token =
  | { type: "word"; text: string; quoted: boolean }
  /** 「(」。「-(」なら negated。 */
  | { type: "open"; negated: boolean }
  | { type: "close" }
  | { type: "or" };

/** 語に分ける (メールの検索の tokenize と同じ決まり)。 */
function tokenize(input: string, grouping: boolean): Token[] {
  const tokens: Token[] = [];
  let current = "";
  let quoted = false;
  let inQuotes = false;
  let depth = 0;
  const push = () => {
    if (grouping && current === "OR" && !quoted) tokens.push({ type: "or" });
    else if (current !== "" || quoted) {
      tokens.push({ type: "word", text: current, quoted });
    }
    current = "";
    quoted = false;
  };
  for (const char of input) {
    if (char === '"' || char === "“" || char === "”") {
      inQuotes = !inQuotes;
      quoted = true;
    } else if (inQuotes) {
      current += char;
    } else if (/\s/u.test(char)) {
      push();
    } else if (
      grouping &&
      char === "(" &&
      !quoted &&
      (current === "" || current === "-")
    ) {
      tokens.push({ type: "open", negated: current === "-" });
      current = "";
      depth += 1;
    } else if (grouping && char === ")" && depth > 0) {
      push();
      tokens.push({ type: "close" });
      depth -= 1;
    } else {
      current += char;
    }
  }
  push();
  return tokens;
}

/** 2026-11-01、2026/11/1 のような日付を YYYY-MM-DD にそろえる。日付でなければ null。 */
export function normalizeSearchDate(value: string): string | null {
  const match = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(value.trim());
  if (!match) return null;
  const [year, month, day] = [
    Number(match[1]),
    Number(match[2]),
    Number(match[3]),
  ];
  const date = new Date(Date.UTC(year, month - 1, day));
  if (
    year < 1970 ||
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    return null;
  }
  return date.toISOString().slice(0, 10);
}

/**
 * during: の値 (2026-11-10 = その日、2026-11 = その月、2026 = その年) を、期間
 * (from から to の前の日まで) にする。区切りは - / . のどれでもよい。期間でなければ null。
 */
export function normalizeSearchPeriod(
  value: string,
): { from: string; to: string } | null {
  const text = value.trim();
  const day = normalizeSearchDate(text);
  if (day) return { from: day, to: nextDay(day) };
  const month = /^(\d{4})[-/.](\d{1,2})$/.exec(text);
  if (month) {
    const from = normalizeSearchDate(`${month[1]}-${month[2]}-1`);
    if (!from) return null;
    const next = new Date(`${from}T00:00:00Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    return { from, to: next.toISOString().slice(0, 10) };
  }
  const year = /^(\d{4})$/.exec(text);
  if (year) {
    const from = normalizeSearchDate(`${year[1]}-1-1`);
    if (!from) return null;
    return { from, to: `${Number(year[1]) + 1}-01-01` };
  }
  return null;
}

/** 語 1 つを条件の葉にする。 */
function leafOf(token: { text: string }): EventSearchLeaf | null {
  let text = token.text;
  let negated = false;
  if (text.startsWith("-") && text.length > 1) {
    negated = true;
    text = text.slice(1);
  }
  const colon = text.search(/[:：]/u);
  const key = colon > 0 ? text.slice(0, colon).toLowerCase() : "";
  const value = colon > 0 ? text.slice(colon + 1) : "";
  const trimmed = value.trim();

  if (key in FIELD_OPERATORS && trimmed !== "") {
    return {
      kind: "text",
      field: FIELD_OPERATORS[key] as EventSearchField,
      text: trimmed,
      negated,
    };
  }
  if (ATTENDEE_OPERATORS.includes(key) && trimmed !== "") {
    return { kind: "attendee", text: trimmed, negated };
  }
  if (CALENDAR_OPERATORS.includes(key) && trimmed !== "") {
    return { kind: "calendar", name: trimmed, negated };
  }
  if (key === "is") {
    if (EVENT_IS_ALL_DAY.test(value))
      return { kind: "allDay", value: !negated };
    if (EVENT_IS_RECURRING.test(value)) {
      return { kind: "recurring", value: !negated };
    }
  }
  if (key === "has") {
    if (EVENT_HAS_ATTENDEES.test(value)) {
      return { kind: "hasAttendees", value: !negated };
    }
    if (EVENT_HAS_LOCATION.test(value)) {
      return { kind: "hasLocation", value: !negated };
    }
  }
  if (!negated && (key === "after" || key === "since")) {
    const date = normalizeSearchDate(value);
    // after: はその日を含まない (次の日以降)。since: はその日を含む。
    if (date) {
      return { kind: "since", date: key === "after" ? nextDay(date) : date };
    }
  }
  if (!negated && (key === "before" || key === "until")) {
    const date = normalizeSearchDate(value);
    if (date) return { kind: "before", date };
  }
  if (!negated && key === "during") {
    const period = normalizeSearchPeriod(value);
    if (period) return { kind: "during", ...period };
  }
  // 演算子として解釈できなければ、入力そのままを語として探す (URL など)。
  const whole = text.trim();
  return whole === ""
    ? null
    : { kind: "text", field: "any", text: whole, negated };
}

/** 条件の木を組み立てる (メールの検索の parseTokens と同じ決まり)。 */
function parseTokens(tokens: Token[]): EventSearchNode[] {
  let index = 0;
  let words = 0;
  const leaf = (token: { text: string }): EventSearchNode | null => {
    const node = leafOf(token);
    if (!node) return null;
    if (
      node.kind === "text" ||
      node.kind === "attendee" ||
      node.kind === "calendar"
    ) {
      if (words >= MAX_EVENT_SEARCH_TERMS) return null;
      words += 1;
    }
    return node;
  };
  const unary = (): EventSearchNode | null => {
    const token = tokens[index];
    if (!token) return null;
    index += 1;
    if (token.type === "open") {
      const children = sequence(true);
      if (children.length === 0) return null;
      const group: EventSearchNode =
        children.length === 1
          ? (children[0] as EventSearchNode)
          : { kind: "and", children };
      return token.negated ? { kind: "not", child: group } : group;
    }
    if (token.type === "word") return leaf(token);
    // 前に何も無い OR は、ただの語として探す。
    if (token.type === "or") return leaf({ text: "OR" });
    return null;
  };
  const disjunction = (): EventSearchNode | null => {
    const first = unary();
    const options = first ? [first] : [];
    while (tokens[index]?.type === "or") {
      index += 1;
      const next = unary();
      if (next) options.push(next);
    }
    if (options.length === 0) return null;
    return options.length === 1
      ? (options[0] as EventSearchNode)
      : { kind: "or", children: options };
  };
  const sequence = (inGroup: boolean): EventSearchNode[] => {
    const nodes: EventSearchNode[] = [];
    while (index < tokens.length) {
      if (tokens[index]?.type === "close") {
        index += 1;
        if (inGroup) break;
        continue;
      }
      const node = disjunction();
      if (node) nodes.push(node);
    }
    return nodes;
  };
  return sequence(false);
}

export type EventSearchOptions = {
  /**
   * OR とかっこを使うか (既定は使う)。検索欄では、メールと同じく今は使わない
   * (false にして、OR もかっこもただの語として探す)。
   */
  grouping?: boolean;
};

export function parseEventSearch(
  input: string,
  options: EventSearchOptions = {},
): ParsedEventSearch {
  return {
    nodes: parseTokens(
      tokenize(input.normalize("NFC"), options.grouping ?? true),
    ),
  };
}

/** 何の条件も無い (全件が当てはまってしまう) 検索かどうか。 */
export function isEmptyEventSearch(search: ParsedEventSearch): boolean {
  return search.nodes.length === 0;
}

/** 条件の木の葉を、NOT の中かどうかと一緒にたどる。 */
export function* eventSearchLeaves(
  nodes: readonly EventSearchNode[],
  inverted = false,
): Generator<{ leaf: EventSearchLeaf; inverted: boolean }> {
  for (const node of nodes) {
    if (node.kind === "and" || node.kind === "or") {
      yield* eventSearchLeaves(node.children, inverted);
    } else if (node.kind === "not") {
      yield* eventSearchLeaves([node.child], !inverted);
    } else {
      yield { leaf: node, inverted };
    }
  }
}

/** 結果で目立たせる語 (場所ごと)。含まないことを求めた語と、参加者・カレンダーの条件は除く。 */
export type EventHighlightTerms = {
  title: string[];
  location: string[];
  notes: string[];
};

export function eventHighlightTerms(
  search: ParsedEventSearch,
): EventHighlightTerms {
  const title = new Set<string>();
  const location = new Set<string>();
  const notes = new Set<string>();
  for (const { leaf, inverted } of eventSearchLeaves(search.nodes)) {
    if (leaf.kind !== "text" || leaf.negated !== inverted) continue;
    if (leaf.field === "any" || leaf.field === "title") title.add(leaf.text);
    if (leaf.field === "any" || leaf.field === "location") {
      location.add(leaf.text);
    }
    if (leaf.field === "any" || leaf.field === "notes") notes.add(leaf.text);
  }
  return { title: [...title], location: [...location], notes: [...notes] };
}

/** 照合に使う予定の項目 (Web の CalendarEvent と API の行のどちらも当てはまる形)。 */
export type SearchableEvent = {
  calendarId: string;
  parentId?: string | null;
  summary: string | null;
  location: string | null;
  description: string | null;
  allDay: boolean;
  /** 時刻付きの開始・終了 (ISO 8601)。 */
  startAt: string | null;
  endAt: string | null;
  /** 終日の開始・終了 (YYYY-MM-DD。終了はその日を含まない)。 */
  startDate: string | null;
  endDate: string | null;
  rrule: string | null;
  rdates?: readonly string[] | null;
  exdates?: readonly string[] | null;
  /** 開始のタイムゾーン (during: で繰り返しを展開するときに使う)。 */
  startTimeZone?: string | null;
  organizer?: { email: string; name?: string } | null;
  attendees?: readonly { email: string; name?: string | null }[] | null;
};

export type EventSearchContext = {
  /** after: / before: の日付の区切りに使うタイムゾーン (IANA 名)。 */
  timeZone: string;
  /**
   * カレンダーの、calendar: で指定できる名前 (カレンダーの名前。誕生日・祝日をまとめたものは
   * 「誕生日」「祝日」も)。分からなければ空。
   */
  calendarNames: (calendarId: string) => readonly string[];
};

/**
 * メモ (HTML のこともある) から、探す対象の文字だけを取り出す。DB の mail_search_html_text の
 * 簡単な写し (タグを除き、よく使う文字参照を戻す)。HTML でなければそのまま返す。
 */
export function eventNotesText(description: string | null): string {
  if (!description) return "";
  if (!/<[a-z!/][^>]*>/iu.test(description)) return description;
  return description
    .replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1\s*>/giu, " ")
    .replace(/<[^>]*>/gu, " ")
    .replace(/&nbsp;/giu, " ")
    .replace(/&lt;/giu, "<")
    .replace(/&gt;/giu, ">")
    .replace(/&quot;/giu, '"')
    .replace(/&#39;|&apos;/giu, "'")
    .replace(/&amp;/giu, "&");
}

/** YYYY-MM-DD の翌日。 */
function nextDay(date: string): string {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() + 1);
  return value.toISOString().slice(0, 10);
}

/** その日の 0 時 (timeZone) の時刻 (ミリ秒)。 */
function startOfDayMs(date: string, timeZone: string): number {
  try {
    return Temporal.PlainDate.from(date).toZonedDateTime(timeZone)
      .epochMilliseconds;
  } catch {
    return Date.parse(`${date}T00:00:00Z`);
  }
}

/**
 * 繰り返しの終わりの日 (RRULE の UNTIL の日付部分、YYYY-MM-DD)。UNTIL が無ければ null
 * (終わりが無いか、回数 (COUNT) で決まる)。API の SQL も同じ見方をする。
 */
export function rruleUntilDate(rrule: string): string | null {
  const match = /UNTIL=(\d{4})(\d{2})(\d{2})/iu.exec(rrule);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

/**
 * after: (その日以降にかかる) に当てはまるか。
 * 繰り返す予定は、終わり (UNTIL) がその日より前でなければ当てはまる。回数で終わるものは
 * 終わりを計算しないので、いつでも当てはまる。追加の回 (RDATE) は、その日以降のものがあれば当てはまる。
 */
function matchesSince(
  event: SearchableEvent,
  date: string,
  timeZone: string,
): boolean {
  if (event.rrule) {
    const until = rruleUntilDate(event.rrule);
    if (until === null || until >= date) return true;
  }
  if (event.rdates?.some((value) => value.slice(0, 10) >= date)) return true;
  if (event.allDay) {
    if (!event.startDate) return false;
    const end =
      event.endDate && event.endDate > event.startDate
        ? event.endDate
        : nextDay(event.startDate);
    return end > date;
  }
  const end = event.endAt ?? event.startAt;
  if (!end) return false;
  return Date.parse(end) >= startOfDayMs(date, timeZone);
}

/** before: (その日より前に始まる) に当てはまるか。繰り返す予定は最初の回で見る。 */
function matchesBefore(
  event: SearchableEvent,
  date: string,
  timeZone: string,
): boolean {
  if (event.allDay) return event.startDate ? event.startDate < date : false;
  if (!event.startAt) return false;
  return Date.parse(event.startAt) < startOfDayMs(date, timeZone);
}

/**
 * during: (その期間にかかる) に当てはまるか。繰り返す予定は、期間の中に回があるかを展開して確かめる
 * (その回だけ変えた例外は別の予定として持っているので、ここでは原本の規則だけで見る)。
 */
function matchesDuring(
  event: SearchableEvent,
  from: string,
  to: string,
  timeZone: string,
): boolean {
  if (event.rrule || (event.rdates?.length ?? 0) > 0) {
    const timing = event.allDay
      ? event.startDate
        ? {
            allDay: true as const,
            startDate: event.startDate,
            endDate:
              event.endDate && event.endDate > event.startDate
                ? event.endDate
                : nextDay(event.startDate),
          }
        : null
      : event.startAt
        ? {
            allDay: false as const,
            startAt: event.startAt,
            endAt: event.endAt ?? event.startAt,
            startTimeZone: event.startTimeZone ?? null,
          }
        : null;
    if (!timing) return false;
    try {
      return (
        expandOccurrences(
          {
            ...timing,
            rrule: event.rrule,
            rdates: event.rdates ? [...event.rdates] : [],
            exdates: event.exdates ? [...event.exdates] : [],
          },
          [],
          { from, to, timeZone },
          { defaultTimeZone: timeZone, limit: 1 },
        ).length > 0
      );
    } catch {
      // 規則を読めなければ、始まりと終わり (UNTIL) だけで見る。
      return (
        matchesSince(event, from, timeZone) &&
        matchesBefore(event, to, timeZone)
      );
    }
  }
  if (event.allDay) {
    if (!event.startDate) return false;
    const end =
      event.endDate && event.endDate > event.startDate
        ? event.endDate
        : nextDay(event.startDate);
    return event.startDate < to && end > from;
  }
  if (!event.startAt) return false;
  const start = Date.parse(event.startAt);
  const end = Date.parse(event.endAt ?? event.startAt);
  // 長さの無い予定 (開始 = 終了) は、開始が期間の中にあればよい。
  return (
    start < startOfDayMs(to, timeZone) &&
    (end > startOfDayMs(from, timeZone) ||
      (end === start && start >= startOfDayMs(from, timeZone)))
  );
}

/** during: の条件があるか (あれば、サーバーは候補を取ってから 1 件ずつ照合する)。 */
export function hasEventSearchPeriod(search: ParsedEventSearch): boolean {
  for (const { leaf } of eventSearchLeaves(search.nodes)) {
    if (leaf.kind === "during") return true;
  }
  return false;
}

/** 繰り返す予定 (原本か、その回だけ変えた例外) か。 */
export function isRecurringEvent(
  event: Pick<SearchableEvent, "rrule" | "rdates" | "parentId">,
): boolean {
  return (
    Boolean(event.rrule) ||
    (event.rdates?.length ?? 0) > 0 ||
    Boolean(event.parentId)
  );
}

/**
 * 予定 1 件が検索に当てはまるか (端末内の検索用。サーバーの SQL と同じ結果になるようにしてある)。
 * 全角と半角・大文字と小文字・空白の有無は区別しない。
 */
export function matchEventSearch(
  search: ParsedEventSearch,
  event: SearchableEvent,
  context: EventSearchContext,
): boolean {
  let parts: Record<Exclude<EventSearchField, "any">, string> | null = null;
  const partsOf = () => {
    parts ??= {
      title: foldForSearch(event.summary ?? ""),
      location: foldForSearch(event.location ?? ""),
      notes: foldForSearch(eventNotesText(event.description)),
    };
    return parts;
  };
  const leafMatches = (leaf: EventSearchLeaf): boolean => {
    switch (leaf.kind) {
      case "text": {
        const needle = foldForSearch(leaf.text);
        let found = true;
        if (needle !== "") {
          const value = partsOf();
          found =
            leaf.field === "any"
              ? value.title.includes(needle) ||
                value.location.includes(needle) ||
                value.notes.includes(needle)
              : value[leaf.field].includes(needle);
        }
        return leaf.negated ? !found : found;
      }
      case "attendee": {
        const needle = foldForSearch(leaf.text);
        const people = [
          ...(event.attendees ?? []),
          ...(event.organizer ? [event.organizer] : []),
        ];
        const found =
          needle === "" ||
          people.some(
            (person) =>
              foldForSearch(person.email).includes(needle) ||
              foldForSearch(person.name ?? "").includes(needle),
          );
        return leaf.negated ? !found : found;
      }
      case "calendar": {
        const target = foldForSearch(leaf.name);
        const found = context
          .calendarNames(event.calendarId)
          .some((name) => foldForSearch(name) === target);
        return leaf.negated ? !found : found;
      }
      case "allDay":
        return event.allDay === leaf.value;
      case "recurring":
        return isRecurringEvent(event) === leaf.value;
      case "hasAttendees":
        return (event.attendees?.length ?? 0) > 0 === leaf.value;
      case "hasLocation":
        return ((event.location ?? "").trim() !== "") === leaf.value;
      case "since":
        return matchesSince(event, leaf.date, context.timeZone);
      case "before":
        return matchesBefore(event, leaf.date, context.timeZone);
      case "during":
        return matchesDuring(event, leaf.from, leaf.to, context.timeZone);
    }
  };
  const matches = (node: EventSearchNode): boolean => {
    switch (node.kind) {
      case "and":
        return node.children.every(matches);
      case "or":
        return node.children.some(matches);
      case "not":
        return !matches(node.child);
      default:
        return leafMatches(node);
    }
  };
  return search.nodes.every(matches);
}
