import { normalizeSearchPeriod } from "@orbit/core/event-search";
import type { ReactNode } from "react";
import type { SearchFilters } from "@/lib/api";

/**
 * 検索欄の入力の扱い (候補を出すための、入力中の語の切り出しと置き換え)。
 * 書き方の解釈そのものはサーバー (apps/api/src/lib/search-query.ts) が行う。
 * 演算子の定義 (書き方 = SearchGrammar) は外から渡せる。省略すると Mail の書き方 (mailSearchGrammar)。
 */

/** 候補に出す演算子の定義 (書き方ごと)。key は入力する文字 (コロンの前、小文字)。 */
export type SearchOperatorSpec = {
  key: string;
  /** 何を指定するか (候補の行に出す)。 */
  label: string;
  /** 入力例 (候補の行の右と、値の入力欄の案内に出す)。 */
  example: string;
  /** 値の入力欄に、この入力例を案内として出す別名。 */
  exampleAliases?: readonly string[];
};

/** 値が決まっている演算子 (is: など) の、値として認める形と、候補に出す値。 */
export type SearchValueSpec = {
  pattern: RegExp;
  options: readonly { value: string; label: string }[];
};

/**
 * 検索の書き方 (演算子の定義)。Mail と Calendar で演算子が違うので、検索欄 (SearchBox) と
 * このファイルの関数に外から渡す。key はすべて小文字。
 */
export type SearchGrammar = {
  /** 候補に出す演算子 (この順に出す)。 */
  operators: readonly SearchOperatorSpec[];
  /** 別名 → 正規の演算子 (アイコンと候補の見出しを決めるのに使う)。別名は候補には出さない。 */
  aliases: Readonly<Record<string, string>>;
  /** 値を自由に入れる演算子 (別名を含む)。 */
  textKeys: readonly string[];
  /** 値が決まっている演算子 (正規の key ごと)。 */
  valueKeys: Readonly<Record<string, SearchValueSpec>>;
  /** 日付を指定する演算子 (別名を含む)。 */
  dateKeys: readonly string[];
  /**
   * dateKeys のうち、値に期間 (2026-11-10 = その日、2026-11 = その月、2026 = その年) を
   * 入れる演算子 (during:)。カレンダーで日を選べば、その日が入る。
   */
  periodKeys?: readonly string[];
  /** 日付の候補 (カレンダー) の見出し (正規の key ごと)。 */
  dateTitles: Readonly<Record<string, string>>;
  /** 相手の候補を出す演算子 (別名を含む)。 */
  contactKeys: readonly string[];
  /** 相手の候補の見出し (正規の key ごと)。 */
  contactTitles: Readonly<Record<string, string>>;
  /** 演算子を入れていない語のときに出す相手の候補の演算子 (「from: 相手」の from)。 */
  defaultContactKey: string;
  /** 名前 (フォルダ・カレンダー) の候補を出す演算子 (別名を含む)。 */
  nameKeys: readonly string[];
  /** 名前の候補の見出し。 */
  nameTitle: string;
  /** チップに出す条件の名前 (別名を含む key ごと)。 */
  chipLabels: Readonly<Record<string, string>>;
  /** チップに出す値の表示名 (「未読」など)。無ければ値をそのまま出す。 */
  valueLabel: (key: string, value: string) => string | undefined;
  /** 最近の検索を残す localStorage の鍵。 */
  historyKey: string;
  /** 検索欄の読み上げ名。 */
  inputLabel: string;
  /** 演算子のアイコン (正規の key ごと)。検索欄 (SearchBox) が使う。 */
  icons?: Readonly<Record<string, ReactNode>>;
};

/** 別名を正規の演算子にする。 */
export function canonicalKey(grammar: SearchGrammar, key: string): string {
  return Object.hasOwn(grammar.aliases, key)
    ? (grammar.aliases[key] ?? key)
    : key;
}

/** 値が決まっている演算子なら、その値の定義 (別名も正規の演算子として見る)。 */
export function valueSpecOf(
  grammar: SearchGrammar,
  key: string,
): SearchValueSpec | undefined {
  const canonical = canonicalKey(grammar, key);
  return Object.hasOwn(grammar.valueKeys, canonical)
    ? grammar.valueKeys[canonical]
    : undefined;
}

/** チップにする (条件として成り立つ) 演算子のすべて (別名を含む)。 */
function chipKeysOf(grammar: SearchGrammar): string[] {
  return [
    ...grammar.textKeys,
    ...Object.keys(grammar.valueKeys),
    ...Object.keys(grammar.aliases).filter((alias) =>
      Object.hasOwn(grammar.valueKeys, grammar.aliases[alias] ?? ""),
    ),
    ...grammar.dateKeys,
  ];
}

/** 候補に出す演算子。key は入力する文字 (コロンの前)。 */
export type SearchOperator = {
  key:
    | "from"
    | "to"
    | "subject"
    | "body"
    | "folder"
    | "has"
    | "is"
    | "after"
    | "before"
    | "during";
  /** 何を指定するか (候補の行に出す)。 */
  label: string;
  /** 入力例 (候補の行の右に出す)。 */
  example: string;
};

export const SEARCH_OPERATORS: readonly SearchOperator[] = [
  { key: "from", label: "差出人", example: "名前やアドレス" },
  { key: "to", label: "宛先 (Cc を含む)", example: "名前やアドレス" },
  { key: "subject", label: "件名", example: "語句" },
  { key: "body", label: "本文", example: "語句" },
  { key: "folder", label: "フォルダ", example: "受信トレイ" },
  { key: "has", label: "添付ファイルあり", example: "attachment" },
  { key: "is", label: "未読・既読・スター付き", example: "unread" },
  { key: "after", label: "この日より後", example: "2026-11-01" },
  { key: "before", label: "この日より前", example: "2026-12-01" },
  { key: "during", label: "この期間 (日・月・年)", example: "2026-11" },
];

/** 演算子の値として選べるもの (has: と is:)。 */
export const OPERATOR_VALUES: Partial<
  Record<SearchOperator["key"], readonly { value: string; label: string }[]>
> = {
  has: [{ value: "attachment", label: "添付ファイルあり" }],
  is: [
    { value: "unread", label: "未読" },
    { value: "read", label: "既読" },
    { value: "starred", label: "スター付き" },
  ],
};

/** フォルダの名前を候補に出す演算子 (in: は Gmail と同じ書き方)。 */
export const FOLDER_OPERATORS = ["folder", "in"] as const;
/** 相手のアドレスを候補に出す演算子。 */
export const ADDRESS_OPERATORS = ["from", "to", "cc"] as const;
/** 日付を指定する演算子。 */
export const DATE_OPERATORS = [
  "after",
  "before",
  "since",
  "until",
  "during",
] as const;

/** カーソルの位置にある語。 */
export type InputToken = {
  /** 入力の中での位置 (start は含み、end は含まない)。 */
  start: number;
  end: number;
  /** 先頭に - が付いている (その語を含まないメールを探す)。 */
  negated: boolean;
  /** コロンの前 (小文字)。演算子が無ければ空文字。 */
  key: string;
  /** コロンの後 (演算子が無ければ語の全体)。囲みの " は除く。 */
  value: string;
};

/** text の中で、caret の位置を含む語を切り出す。空白の上なら長さ 0 の語を返す。 */
export function tokenAt(text: string, caret: number): InputToken {
  const [from, to] = tokenRanges(text).find(
    ([start, end]) => caret >= start && caret <= end,
  ) ?? [caret, caret];
  return parseToken(text, from, to);
}

/** 空白で区切った語の位置。"..." の中の空白は区切りにしない (サーバーと同じ)。 */
function tokenRanges(text: string): [number, number][] {
  let start = 0;
  let inQuotes = false;
  const ranges: [number, number][] = [];
  for (let index = 0; index <= text.length; index += 1) {
    const char = text[index];
    if (char === '"' || char === "“" || char === "”") inQuotes = !inQuotes;
    const boundary =
      index === text.length || (!inQuotes && /\s/u.test(char ?? ""));
    if (boundary) {
      ranges.push([start, index]);
      start = index + 1;
    }
  }
  return ranges;
}

function parseToken(text: string, from: number, to: number): InputToken {
  let raw = text.slice(from, to);
  let negated = false;
  if (raw.startsWith("-")) {
    negated = true;
    raw = raw.slice(1);
  }
  const colon = raw.search(/[:：]/u);
  const key = colon > 0 ? raw.slice(0, colon).toLowerCase() : "";
  const value = (colon > 0 ? raw.slice(colon + 1) : raw).replace(/["“”]/gu, "");
  return { start: from, end: to, negated, key, value };
}

/** OR やかっこでまとめた条件の中身 (グループのチップの中に、入力の順に並べて出す)。 */
export type GroupItem =
  | { kind: "chip"; chip: SearchChip }
  | { kind: "or" }
  /** 条件以外の語と、かっこ (「(」「-(」「)」)。 */
  | { kind: "text"; text: string };

/** 検索欄の中で、まとまった要素 (チップ) として出す、成立した条件。 */
export type SearchChip = {
  /** 入力の書き方そのまま (「from:sato@example.com」など)。 */
  raw: string;
  key: string;
  value: string;
  negated: boolean;
  /**
   * OR やかっこでまとめたグループなら、その中身 (key と value は空)。グループはまとめて 1 つの条件
   * (ほかの条件とは「かつ」) なので、ほかのチップと同じく先頭へ並べ直しても意味は変わらない。
   */
  items?: GroupItem[];
};

const TEXT_KEYS = ["from", "to", "cc", "subject", "body", "folder", "in"];
const HAS_VALUES = /^(attachment|attachments|添付)$/iu;
const IS_VALUES = /^(unread|read|starred|flagged|未読|既読|スター)$/iu;
const DATE_VALUE = /^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/u;

/** 演算子として成立している (サーバーが条件として扱う) か。 */
function isCompleteOperator(
  token: InputToken,
  grammar: SearchGrammar,
): boolean {
  if (token.value === "") return false;
  if (grammar.textKeys.includes(token.key)) return true;
  const values = valueSpecOf(grammar, token.key);
  if (values) return values.pattern.test(token.value);
  if (grammar.dateKeys.includes(token.key)) {
    // 日付の除外 (-after:) はサーバーが条件として扱わないので、チップにしない。
    if (token.negated) return false;
    return grammar.periodKeys?.includes(token.key)
      ? normalizeSearchPeriod(token.value) !== null
      : DATE_VALUE.test(token.value);
  }
  return false;
}

/**
 * OR とかっこを使うか。検索欄では今は使わない (あおいさんの判断、2026-11-25)。サーバーも検索欄の検索では
 * OR とかっこをただの語として探すので、まとめてチップにすることもしない。使うときは true にし、
 * サーバー (routes/search.ts) と search-local.ts の grouping も合わせて戻す。
 */
export const SEARCH_GROUPING = false;

type Word = { from: number; to: number; word: string };

/** 語の頭の「(」「-(」の数から、語の終わりの「)」の数を引いたもの。 */
function parenDelta(word: string): number {
  const opens = /^-?(\(+)/u.exec(word)?.[1]?.length ?? 0;
  const closes = /(\)+)$/u.exec(word)?.[1]?.length ?? 0;
  return opens - closes;
}

/**
 * 入力を、ひとまとまりの条件 (単位) に分ける。ふつうは語 1 つが 1 つの単位で、OR でつないだ語と、
 * かっこの中の語はまとめて 1 つの単位にする (サーバーの解釈と同じく、OR は空白より強く結び付く)。
 * depth は、閉じていないかっこの数。
 */
function splitUnits(
  text: string,
  grouping: boolean,
): { from: number; to: number; words: Word[]; depth: number }[] {
  const words = tokenRanges(text)
    .filter(([from, to]) => from < to)
    .map(([from, to]) => ({ from, to, word: text.slice(from, to) }));
  if (!grouping) {
    return words.map((word) => ({ ...word, words: [word], depth: 0 }));
  }
  const units: { from: number; to: number; words: Word[]; depth: number }[] =
    [];
  let index = 0;
  while (index < words.length) {
    let end = index;
    let depth = Math.max(0, parenDelta(words[index]?.word ?? ""));
    for (;;) {
      if (depth > 0 && end + 1 < words.length) {
        end += 1;
        depth = Math.max(0, depth + parenDelta(words[end]?.word ?? ""));
        continue;
      }
      if (words[end + 1]?.word === "OR" && words[end]?.word !== "OR") {
        end += 1;
        if (end + 1 < words.length) {
          end += 1;
          depth = Math.max(0, depth + parenDelta(words[end]?.word ?? ""));
          continue;
        }
      }
      break;
    }
    const unit = words.slice(index, end + 1);
    units.push({
      from: unit[0]?.from ?? 0,
      to: unit[unit.length - 1]?.to ?? 0,
      words: unit,
      depth,
    });
    index = end + 1;
  }
  return units;
}

/** まとまりの中の語を、グループのチップの中身にする。 */
function groupItems(
  text: string,
  words: readonly Word[],
  grammar: SearchGrammar,
): GroupItem[] {
  const items: GroupItem[] = [];
  for (const { from, to, word } of words) {
    if (word === "OR") {
      items.push({ kind: "or" });
      continue;
    }
    const open = /^-?\(+/u.exec(word)?.[0] ?? "";
    const close = /\)+$/u.exec(word.slice(open.length))?.[0] ?? "";
    if (open) items.push({ kind: "text", text: open });
    const innerFrom = from + open.length;
    const innerTo = to - close.length;
    if (innerFrom < innerTo) {
      const token = parseToken(text, innerFrom, innerTo);
      const raw = text.slice(innerFrom, innerTo);
      items.push(
        isCompleteOperator(token, grammar)
          ? {
              kind: "chip",
              chip: {
                raw,
                key: token.key,
                value: token.value,
                negated: token.negated,
              },
            }
          : { kind: "text", text: raw },
      );
    }
    if (close) items.push({ kind: "text", text: close });
  }
  return items;
}

/** まとまりを入力し終えたか (後ろに空白があり、OR で終わっておらず、かっこが閉じている)。 */
function isUnitDone(
  text: string,
  unit: { to: number; words: Word[]; depth: number },
  last: boolean,
): boolean {
  if (unit.to >= text.length) return false;
  if (!last) return true;
  const end = unit.words[unit.words.length - 1]?.word;
  return unit.depth === 0 && !(unit.words.length > 1 && end === "OR");
}

/**
 * 入力を、成立した条件 (チップ) と、それ以外 (欄に残す文字) に分ける。
 * 条件は後ろに空白があるもの (入力し終えたもの) だけをチップにし、入力中の語は欄に残す。
 * OR やかっこでまとめた条件は、入力し終えたらまとめて 1 つのグループのチップにする。
 * rest は、チップにした語と、その後ろの空白を取り除いた入力。
 */
export function splitChips(
  text: string,
  grouping = SEARCH_GROUPING,
  grammar: SearchGrammar = mailSearchGrammar,
): {
  chips: SearchChip[];
  rest: string;
} {
  const chips: SearchChip[] = [];
  let rest = "";
  let last = 0;
  const units = splitUnits(text, grouping);
  units.forEach((unit, index) => {
    if (!isUnitDone(text, unit, index === units.length - 1)) return;
    if (unit.words.length === 1) {
      const token = parseToken(text, unit.from, unit.to);
      if (!isCompleteOperator(token, grammar)) return;
      chips.push({
        raw: text.slice(unit.from, unit.to),
        key: token.key,
        value: token.value,
        negated: token.negated,
      });
    } else {
      chips.push({
        raw: text.slice(unit.from, unit.to),
        key: "",
        value: "",
        negated: false,
        items: groupItems(text, unit.words, grammar),
      });
    }
    rest += text.slice(last, unit.from);
    // 後ろの空白も 1 つ取り除く。
    last = unit.to + 1;
  });
  rest += text.slice(last);
  return { chips, rest };
}

/** チップと欄の文字を、検索欄の入力に戻す。チップは確定した印として後ろに空白を残す。 */
export function joinChips(chips: readonly SearchChip[], rest: string): string {
  if (chips.length === 0) return rest;
  return `${chips.map((chip) => chip.raw).join(" ")} ${rest}`;
}

/** 入力中の条件 (末尾の「from:…」)。値はチップの中の欄で入力する。 */
export type EditingChip = {
  key: string;
  negated: boolean;
  /** 「from:」「-to:」など、コロンまで。 */
  prefix: string;
  /** コロンの後 (" を含めた入力そのまま)。 */
  value: string;
};

/** 末尾で入力中の、OR やかっこでつないでいる途中のまとまり (「from:a OR」まで入れたところなど)。 */
export type OpenGroup = {
  /** 入力の書き方そのまま (後ろの空白は含まない)。 */
  raw: string;
  items: GroupItem[];
};

export type SearchInputParts = {
  /** 入力し終えた条件。 */
  chips: SearchChip[];
  /** 条件以外の語。 */
  rest: string;
  /** 末尾でつないでいる途中のまとまり。この後ろに、入力中の条件 (editing) か語 (tail) が続く。 */
  open?: OpenGroup | null;
  /** open の後ろで入力中の、条件ではない語。 */
  tail?: string;
  /** 末尾で入力中の条件。無ければ null (欄には rest か tail を出す)。 */
  editing: EditingChip | null;
};

/** 値の中に、" で囲まれていない空白があるか (あれば、値を入力し終えた)。 */
export function hasOpenSpace(value: string): boolean {
  let inQuotes = false;
  for (const char of value) {
    if (char === '"' || char === "“" || char === "”") inQuotes = !inQuotes;
    else if (!inQuotes && /\s/u.test(char)) return true;
  }
  return false;
}

/**
 * 入力を、入力し終えた条件 (チップ)、それ以外の語、末尾で入力中の条件に分ける。
 * 演算子はコロンを入れた時点で「入力中の条件」になり、値を入れて空白で区切るとチップになる。
 */
export function splitSearchInput(
  text: string,
  grouping = SEARCH_GROUPING,
  grammar: SearchGrammar = mailSearchGrammar,
): SearchInputParts {
  const units = splitUnits(text, grouping);
  const unit = units[units.length - 1];
  if (!unit || isUnitDone(text, unit, true)) {
    return {
      ...splitChips(text, grouping, grammar),
      open: null,
      tail: "",
      editing: null,
    };
  }
  // 末尾のまとまりを入力している途中。後ろに空白が無ければ、最後の語を入力している。
  const typing =
    unit.to === text.length ? unit.words[unit.words.length - 1] : null;
  const done = typing ? unit.words.slice(0, -1) : unit.words;
  const match = typing ? /^(-?)([a-z]+)([:：])(.*)$/iu.exec(typing.word) : null;
  const key = match?.[2]?.toLowerCase() ?? "";
  const editing: EditingChip | null =
    match && chipKeysOf(grammar).includes(key)
      ? {
          key,
          negated: match[1] === "-",
          prefix: `${match[1]}${match[2]}${match[3]}`,
          value: match[4] ?? "",
        }
      : null;
  if (done.length === 0) {
    // 語 1 つだけ: 条件なら入力中のチップ、そうでなければ欄の語。
    if (!editing || !typing) {
      return {
        ...splitChips(text, grouping, grammar),
        open: null,
        tail: "",
        editing: null,
      };
    }
    const { chips, rest } = splitChips(
      text.slice(0, typing.from),
      grouping,
      grammar,
    );
    return { chips, rest: rest.trimEnd(), open: null, tail: "", editing };
  }
  const { chips, rest } = splitChips(
    text.slice(0, unit.from),
    grouping,
    grammar,
  );
  return {
    chips,
    rest: rest.trimEnd(),
    open: {
      raw: text.slice(unit.from, done[done.length - 1]?.to ?? unit.from),
      items: groupItems(text, done, grammar),
    },
    tail: typing && !editing ? typing.word : "",
    editing,
  };
}

/** splitSearchInput の結果を、検索欄の入力に戻す。 */
export function joinSearchInput(parts: SearchInputParts): string {
  const spacer = (text: string) =>
    text === "" || /\s$/u.test(text) ? "" : " ";
  let text = joinChips(parts.chips, parts.rest);
  if (parts.open) text = `${text}${spacer(text)}${parts.open.raw} `;
  if (parts.editing) {
    return `${text}${spacer(text)}${parts.editing.prefix}${parts.editing.value}`;
  }
  return parts.open ? `${text}${parts.tail ?? ""}` : text;
}

const CHIP_LABELS: Record<string, string> = {
  from: "差出人",
  to: "宛先",
  cc: "宛先",
  subject: "件名",
  body: "本文",
  folder: "フォルダ",
  in: "フォルダ",
  has: "添付",
  is: "状態",
  after: "より後",
  since: "より後",
  before: "より前",
  until: "より前",
  during: "期間",
};

const STATE_LABELS: Record<string, string> = {
  unread: "未読",
  read: "既読",
  starred: "スター付き",
  flagged: "スター付き",
  attachment: "あり",
  attachments: "あり",
  添付: "あり",
};

/** チップに出す名前と値 (「差出人」「sato@example.com」など)。 */
export function chipLabel(
  chip: SearchChip,
  grammar: SearchGrammar = mailSearchGrammar,
): { label: string; value: string } {
  const label = grammar.chipLabels[chip.key] ?? chip.key;
  const value = grammar.valueLabel(chip.key, chip.value) ?? chip.value;
  return { label, value };
}

/** 値に空白が含まれるなら " で囲む。 */
export function quoteValue(value: string): string {
  return /\s/u.test(value) ? `"${value.replace(/["“”]/gu, "")}"` : value;
}

/**
 * 語を置き換える。後ろに空白を 1 つ足し (続けて入力できるように)、カーソルはその後に置く。
 * replacement が ":" で終わる (演算子だけを入れた) ときは、空白を足さずに値の入力を待つ。
 */
export function replaceToken(
  text: string,
  token: Pick<InputToken, "start" | "end">,
  replacement: string,
): { text: string; caret: number } {
  const before = text.slice(0, token.start);
  const after = text.slice(token.end).replace(/^\s+/u, "");
  const spacer = replacement.endsWith(":") ? "" : " ";
  const next = `${before}${replacement}${spacer}${after}`;
  return {
    text: next,
    caret: before.length + replacement.length + spacer.length,
  };
}

/** 値をまだ入れていない演算子 (「from:」だけなど) か。 */
function isIncompleteOperator(part: string, grammar: SearchGrammar): boolean {
  const match = /^-?([a-z]+)[:：]$/iu.exec(part);
  return (
    match !== null &&
    chipKeysOf(grammar).includes((match[1] ?? "").toLowerCase())
  );
}

/**
 * 入力の途中の、値をまだ入れていない演算子 (「from:」だけなど) を除いた検索の語。
 * そのままサーバーへ送ると「from:」という語を探してしまう。
 */
export function completeQuery(
  text: string,
  grammar: SearchGrammar = mailSearchGrammar,
): string {
  return text
    .trim()
    .split(/\s+/u)
    .filter((part) => !isIncompleteOperator(part, grammar))
    .join(" ");
}

/** 入力の語の数 (最近の検索に残すかどうかの判断に使う)。 */
export function normalizeQuery(text: string): string {
  return text.trim().replace(/\s+/gu, " ");
}

/** YYYY-MM-DD の翌日。 */
function nextDay(date: string): string {
  return addDays(date, 1);
}

/** YYYY-MM-DD の days 日後 (負なら前)。 */
function addDays(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const next = new Date(
    Date.UTC(year ?? 1970, (month ?? 1) - 1, (day ?? 1) + days),
  );
  return next.toISOString().slice(0, 10);
}

/**
 * 以前の検索画面の絞り込み条件 (差出人の欄など) を、検索欄の書き方にする。
 * 期間の終わりはその日を含んでいたので、before: には翌日を入れる。
 */
export function filtersToText(text: string, filters: SearchFilters): string {
  const parts: string[] = [];
  if (text.trim() !== "") parts.push(text.trim());
  if (filters.from.trim())
    parts.push(`from:${quoteValue(filters.from.trim())}`);
  if (filters.to.trim()) parts.push(`to:${quoteValue(filters.to.trim())}`);
  if (filters.subject.trim()) {
    parts.push(`subject:${quoteValue(filters.subject.trim())}`);
  }
  // 始まりはその日を含んでいたので、after: (その日を含まない) には前の日を入れる。
  if (filters.since) parts.push(`after:${addDays(filters.since, -1)}`);
  if (filters.until) parts.push(`before:${nextDay(filters.until)}`);
  if (filters.hasAttachment) parts.push("has:attachment");
  if (filters.unread) parts.push("is:unread");
  if (filters.flagged) parts.push("is:starred");
  return parts.join(" ");
}

const HISTORY_KEY = "mail.search-history.v1";
const HISTORY_LIMIT = 8;

/** この端末で最近検索した語 (新しい順)。 */
export function readSearchHistory(
  grammar: SearchGrammar = mailSearchGrammar,
): string[] {
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(grammar.historyKey) ?? "[]",
    );
    return Array.isArray(value)
      ? value.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
}

/** 最近の検索に加える (同じものは先頭へ移す)。 */
export function addSearchHistory(history: string[], text: string): string[] {
  const query = normalizeQuery(text);
  if (query === "") return history;
  return [query, ...history.filter((item) => item !== query)].slice(
    0,
    HISTORY_LIMIT,
  );
}

/** 最近の検索から 1 件を除く。 */
export function removeSearchHistory(history: string[], text: string): string[] {
  return history.filter((item) => item !== text);
}

export function writeSearchHistory(
  history: string[],
  grammar: SearchGrammar = mailSearchGrammar,
): void {
  try {
    window.localStorage.setItem(grammar.historyKey, JSON.stringify(history));
  } catch {
    // 保存できなくても検索はできる。
  }
}

/** チップを「from:」などのコロンまでと、その後ろ (値) に分ける。 */
export function splitChipRaw(
  raw: string,
): { prefix: string; value: string } | null {
  const match = /^(-?[a-z]+[:：])(.*)$/iu.exec(raw);
  return match ? { prefix: match[1] ?? "", value: match[2] ?? "" } : null;
}

/** その場で編集しているチップ。 */
export type InPlaceDraft = {
  key: string;
  negated: boolean;
  prefix: string;
  value: string;
};

/**
 * 確定したチップのうち 1 つをその場で編集しているときの、入力の全体。
 * others は編集中のもの以外のチップ、at は編集中のチップの位置。値が空なら条件ごと除き、
 * 引用符を閉じ忘れていれば閉じる。
 */
export function inPlaceText(
  others: readonly SearchChip[],
  at: number,
  draft: InPlaceDraft,
  rest: string,
): string {
  const value = draft.value.trim();
  if (value === "") return joinChips(others, rest);
  const quotes = (value.match(/["“”]/gu) ?? []).length;
  const raw = `${draft.prefix}${value}${quotes % 2 === 1 ? '"' : ""}`;
  const chips = [...others];
  chips.splice(Math.min(at, chips.length), 0, {
    raw,
    key: draft.key,
    value: value.replace(/["“”]/gu, ""),
    negated: draft.negated,
  });
  return joinChips(chips, rest);
}

/** Mail の検索の書き方 (検索欄と、このファイルの関数の既定)。 */
export const mailSearchGrammar: SearchGrammar = {
  operators: SEARCH_OPERATORS.map((operator) =>
    operator.key === "to" ? { ...operator, exampleAliases: ["cc"] } : operator,
  ),
  aliases: { cc: "to", in: "folder", since: "after", until: "before" },
  textKeys: TEXT_KEYS,
  valueKeys: {
    has: { pattern: HAS_VALUES, options: OPERATOR_VALUES.has ?? [] },
    is: { pattern: IS_VALUES, options: OPERATOR_VALUES.is ?? [] },
  },
  dateKeys: DATE_OPERATORS,
  dateTitles: {
    after: "この日より後のメールを探す",
    before: "この日より前のメールを探す",
    during: "この日のメールを探す",
  },
  periodKeys: ["during"],
  contactKeys: ADDRESS_OPERATORS,
  contactTitles: { from: "差出人", to: "宛先" },
  defaultContactKey: "from",
  nameKeys: FOLDER_OPERATORS,
  nameTitle: "フォルダ",
  chipLabels: CHIP_LABELS,
  valueLabel: (_key, value) => STATE_LABELS[value.toLowerCase()],
  historyKey: HISTORY_KEY,
  inputLabel: "メールを検索",
};
