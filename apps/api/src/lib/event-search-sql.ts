import {
  type EventSearchLeaf,
  type EventSearchNode,
  eventSearchLeaves,
  isBirthdaysCalendar,
  isHolidaysCalendar,
  type ParsedEventSearch,
} from "@orbit/core";
import { eventAttendees, eventSearch, events } from "@orbit/db";
import { and, not, or, type SQL, sql } from "drizzle-orm";
import { foldForSearch } from "./search-fold.js";

/**
 * 予定の検索欄の書き方 (@orbit/core の parseEventSearch の結果) を、events への SQL の条件にする。
 * 結果は端末内の照合 (@orbit/core の matchEventSearch) と同じになるようにしてある
 * (片方を変えるときは、もう片方もそろえること)。
 */

/**
 * 検索用の文字列 (event_search.doc) のどの部分を探すか。doc は「タイトル \x01 場所 \x01 メモ」
 * なので、split_part(doc, chr(1), n) の n。0 は全体。
 */
const FIELD_PARTS = { any: 0, title: 1, location: 2, notes: 3 } as const;

/**
 * JavaScript の String.prototype.trim が除く空白 (場所が入っているかの判定を matchEventSearch とそろえる)。
 * PostgreSQL の trim は半角の空白しか除かないので、正規表現の文字の集まりで見る。
 */
const TRIM_SPACES = String.fromCodePoint(
  0x09,
  0x0a,
  0x0b,
  0x0c,
  0x0d,
  0x20,
  0xa0,
  0x1680,
  0x2000,
  0x2001,
  0x2002,
  0x2003,
  0x2004,
  0x2005,
  0x2006,
  0x2007,
  0x2008,
  0x2009,
  0x200a,
  0x2028,
  0x2029,
  0x202f,
  0x205f,
  0x3000,
  0xfeff,
);
/** 空白でない文字を 1 つでも含む、の正規表現。 */
const NOT_BLANK = `[^${TRIM_SPACES}]`;

/** calendar: の照合に使うカレンダーの行 (calendars の一部)。 */
export type SearchCalendar = {
  id: string;
  name: string;
  source: string;
  remoteId?: string | null;
  providerState?: unknown;
};

/** 誕生日・祝日のカレンダーをまとめて指す名前 (画面でまとめて出している名前と同じ)。 */
const BIRTHDAYS_NAME = foldForSearch("誕生日");
const HOLIDAYS_NAME = foldForSearch("祝日");

/**
 * calendar: で指定した名前に当てはまるカレンダーの ID。名前は foldForSearch でそろえて完全一致。
 * 「誕生日」「祝日」は、誕生日・祝日のカレンダー (画面ではそれぞれ 1 つにまとめて出している) も含む。
 */
export function calendarIdsNamed(
  name: string,
  calendars: readonly SearchCalendar[],
): string[] {
  const target = foldForSearch(name);
  return calendars
    .filter(
      (calendar) =>
        foldForSearch(calendar.name) === target ||
        (target === BIRTHDAYS_NAME && isBirthdaysCalendar(calendar)) ||
        (target === HOLIDAYS_NAME && isHolidaysCalendar(calendar)),
    )
    .map((calendar) => calendar.id);
}

/**
 * calendar: で指定した名前に当てはまるカレンダーの名前の一覧 (matchEventSearch の calendarNames 用)。
 * calendarIdsNamed と同じ見方をする。
 */
export function searchCalendarNames(calendar: SearchCalendar): string[] {
  return [
    calendar.name,
    ...(isBirthdaysCalendar(calendar) ? ["誕生日"] : []),
    ...(isHolidaysCalendar(calendar) ? ["祝日"] : []),
  ];
}

/** 検索に calendar: の条件があるか (カレンダーの行を読む必要があるか)。 */
export function hasCalendarTerm(search: ParsedEventSearch): boolean {
  for (const { leaf } of eventSearchLeaves(search.nodes)) {
    if (leaf.kind === "calendar") return true;
  }
  return false;
}

export type EventSearchConditionOptions = {
  /** 利用者 (event_search を絞る)。 */
  userId: string;
  /** after: / before: / since: / during: の日付の区切りに使うタイムゾーン。省略すると UTC。 */
  timeZone?: string;
  /** 利用者のカレンダー (calendar: の照合に使う)。calendar: が無ければ空でよい。 */
  calendars?: readonly SearchCalendar[];
};

/**
 * 予定の検索の書き方全体を、events への条件 1 つにする。and / or / not の木もここで組み立てる
 * (メールの searchCondition と同じ)。条件が無ければ undefined。
 *
 * 葉の条件は NULL にならないようにしてある (NOT の中で使っても、端末内の照合と結果が変わらないように)。
 * during: だけは、当てはまる予定を必ず含む広めの条件になる (繰り返しを展開しないため)。
 * during: があるとき (hasEventSearchPeriod) は、結果を matchEventSearch で確かめること。
 */
export function eventSearchCondition(
  search: Pick<ParsedEventSearch, "nodes">,
  options: EventSearchConditionOptions,
): SQL | undefined {
  const timeZone = options.timeZone ?? "UTC";
  const calendars = options.calendars ?? [];
  const startOfDay = (date: string) =>
    sql`(${date}::date::timestamp at time zone ${timeZone})`;
  /** rdates が配列ならその値、そうでなければ空の配列。 */
  const rdates = sql`(case when jsonb_typeof(${events.rdates}) = 'array' then ${events.rdates} else '[]'::jsonb end)`;
  const hasRrule = sql`coalesce(${events.rrule}, '') <> ''`;

  const leafCondition = (leaf: EventSearchLeaf, inverted: boolean): SQL => {
    switch (leaf.kind) {
      case "text": {
        if (foldForSearch(leaf.text) === "") {
          // 空白だけの語などは、どの予定にも含まれるとみなす (端末内の照合と同じ)。
          return leaf.negated ? sql`false` : sql`true`;
        }
        const value = sql`mail_search_normalize(${leaf.text})`;
        const part = FIELD_PARTS[leaf.field];
        const target =
          part === 0
            ? sql`${eventSearch.doc}`
            : sql`split_part(${eventSearch.doc}, chr(1), ${part}::int)`;
        // 索引 (event_search_grams_idx) で候補を引き、LIKE で確かめる。offset 0 は、
        // 副問い合わせを外へ畳み込ませず、先に索引で候補を絞らせるため。
        const condition = sql`${events.id} in (
          select ${eventSearch.eventId} from ${eventSearch}
          where ${eventSearch.userId} = ${options.userId}
            and mail_search_grams(${eventSearch.doc}) @> mail_search_query_grams(${value})
            and ${target} like mail_search_like_pattern(${value})
          offset 0
        )`;
        return leaf.negated ? not(condition) : condition;
      }
      case "attendee": {
        if (foldForSearch(leaf.text) === "") {
          return leaf.negated ? sql`false` : sql`true`;
        }
        // 参加者と主催者は数が少ないので、索引を使わずに 1 件ずつ確かめる。
        const pattern = sql`mail_search_like_pattern(mail_search_normalize(${leaf.text}))`;
        const matches = (value: SQL) =>
          sql`coalesce(mail_search_normalize(${value}) like ${pattern}, false)`;
        const condition = sql`(exists (
          select 1 from ${eventAttendees}
          where ${eventAttendees.eventId} = ${events.id}
            and (${matches(sql`${eventAttendees.email}`)} or ${matches(sql`${eventAttendees.name}`)})
        ) or ${matches(sql`${events.organizer} ->> 'email'`)}
          or ${matches(sql`${events.organizer} ->> 'name'`)})`;
        return leaf.negated ? not(condition) : condition;
      }
      case "calendar": {
        // 名前の照合は JavaScript で行う (誕生日・祝日をまとめた名前があるため)。
        const ids = calendarIdsNamed(leaf.name, calendars);
        const condition =
          ids.length === 0
            ? sql`false`
            : sql`${events.calendarId} in (${sql.join(
                ids.map((id) => sql`${id}::uuid`),
                sql`, `,
              )})`;
        return leaf.negated ? not(condition) : condition;
      }
      case "allDay":
        return leaf.value ? sql`${events.allDay}` : sql`not ${events.allDay}`;
      case "recurring": {
        const condition = sql`(${hasRrule}
          or jsonb_array_length(${rdates}) > 0
          or ${events.parentId} is not null)`;
        return leaf.value ? condition : not(condition);
      }
      case "hasAttendees": {
        const condition = sql`exists (
          select 1 from ${eventAttendees} where ${eventAttendees.eventId} = ${events.id}
        )`;
        return leaf.value ? condition : not(condition);
      }
      case "hasLocation": {
        const condition = sql`coalesce(${events.location} ~ ${NOT_BLANK}, false)`;
        return leaf.value ? condition : not(condition);
      }
      case "since": {
        // 繰り返す予定は、終わり (UNTIL の日付) がその日より前でなければ当てはまる
        // (UNTIL が無ければ終わらないか回数で終わるので、いつでも当てはまる)。
        // 追加の回 (RDATE) は、その日以降のものがあれば当てはまる。
        const compact = leaf.date.replaceAll("-", "");
        return sql`(
          (${hasRrule} and coalesce(
            substring(${events.rrule} from '(?i)UNTIL=([0-9]{8})') collate "C" >= ${compact},
            true
          ))
          or exists (
            select 1 from jsonb_array_elements_text(${rdates}) as rdate(value)
            where left(rdate.value, 10) collate "C" >= ${leaf.date}
          )
          or coalesce(case when ${events.allDay} then
            (case when ${events.endDate} > ${events.startDate} then ${events.endDate}
              else ${events.startDate} + 1 end) > ${leaf.date}::date
          else
            coalesce(${events.endAt}, ${events.startAt}) >= ${startOfDay(leaf.date)}
          end, false)
        )`;
      }
      case "before":
        return sql`coalesce(case when ${events.allDay} then ${events.startDate} < ${leaf.date}::date
          else ${events.startAt} < ${startOfDay(leaf.date)} end, false)`;
      case "during": {
        // 繰り返す予定は回を展開しないと決まらないので、ここでは当てはまる予定を必ず含む広めの条件にし、
        // ルートが matchEventSearch で 1 件ずつ確かめる (メールの search-sql.ts の loose と同じ考え方)。
        // NOT の中では、外側の結果が狭まらないよう false にする。
        if (inverted) return sql`false`;
        const from = startOfDay(leaf.from);
        const to = startOfDay(leaf.to);
        const end = sql`coalesce(${events.endAt}, ${events.startAt})`;
        return sql`coalesce(
          case when ${hasRrule} then
            case when ${events.allDay} then ${events.startDate} < ${leaf.to}::date
              else ${events.startAt} < ${to} end
          when jsonb_array_length(${rdates}) > 0 then true
          when ${events.allDay} then
            ${events.startDate} < ${leaf.to}::date
            and (case when ${events.endDate} > ${events.startDate} then ${events.endDate}
              else ${events.startDate} + 1 end) > ${leaf.from}::date
          else
            ${events.startAt} < ${to}
            and (${end} > ${from} or (${end} = ${events.startAt} and ${events.startAt} >= ${from}))
          end,
          false
        )`;
      }
    }
  };
  // inverted: NOT の中 (含まないことを求める側) にあるか。
  const build = (node: EventSearchNode, inverted: boolean): SQL | undefined => {
    switch (node.kind) {
      case "and":
        return and(...node.children.map((child) => build(child, inverted)));
      case "or":
        return or(...node.children.map((child) => build(child, inverted)));
      case "not": {
        const inner = build(node.child, !inverted);
        return inner ? not(inner) : undefined;
      }
      default:
        return leafCondition(node, inverted);
    }
  };
  if (search.nodes.length === 0) return undefined;
  return and(...search.nodes.map((node) => build(node, false)));
}
