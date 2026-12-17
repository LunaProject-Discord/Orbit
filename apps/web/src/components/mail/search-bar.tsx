"use client";

import { cn } from "cn";
import {
  AtSignIcon,
  CalendarIcon,
  ClockIcon,
  FileSearchIcon,
  FlagIcon,
  FolderIcon,
  PaperclipIcon,
  TagIcon,
  TextIcon,
  UserIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ja } from "react-day-picker/locale";
import { createPortal } from "react-dom";
import { Hint } from "@/components/hint";
import {
  SEARCH_EXPANDED_ONLY,
  SearchBackButton,
  SearchFieldIcon,
  searchFrameClass,
  searchRootClass,
  searchWrapperClass,
  useSearchRoom,
} from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { formatDateValue, parseDateValue } from "@/components/ui/date-picker";
import type { Account, MailboxSummary, SearchParams } from "@/lib/api";
import { keepEdgeArrowKey } from "@/lib/edge-arrow-key";
import { isImeKey } from "@/lib/ime";
import {
  type ContactSuggestion,
  useSearchContacts,
} from "@/lib/search-contacts";
import { type FolderSuggestion, folderSuggestions } from "@/lib/search-folders";
import {
  addSearchHistory,
  canonicalKey,
  chipLabel,
  completeQuery,
  type GroupItem,
  hasOpenSpace,
  type InPlaceDraft,
  type InputToken,
  inPlaceText,
  joinChips,
  joinSearchInput,
  mailSearchGrammar,
  normalizeQuery,
  quoteValue,
  readSearchHistory,
  removeSearchHistory,
  replaceToken,
  SEARCH_GROUPING,
  type SearchChip,
  type SearchGrammar,
  type SearchInputParts,
  type SearchOperator,
  splitChipRaw,
  splitChips,
  splitSearchInput,
  tokenAt,
  valueSpecOf,
  writeSearchHistory,
} from "@/lib/search-input";

/** 検索欄の id。ショートカットキー (/) でここへ移動する。 */
export const SEARCH_INPUT_ID = "mail-search-input";

/** 候補の 1 行。 */
type Suggestion = {
  id: string;
  icon: ReactNode;
  label: ReactNode;
  /** 読み上げ用の名前 (label が文字だけでないとき)。 */
  ariaLabel?: string;
  /** 行の右に添える説明。 */
  detail?: ReactNode;
  apply: () => void;
  /** 候補から消せる行 (最近の検索) なら、消す処理。 */
  remove?: () => void;
};

type Section = { title: string; items: Suggestion[]; action?: ReactNode };

const operatorIcons: Record<SearchOperator["key"], ReactNode> = {
  from: <UserIcon />,
  to: <AtSignIcon />,
  subject: <TagIcon />,
  body: <TextIcon />,
  folder: <FolderIcon />,
  has: <PaperclipIcon />,
  is: <FlagIcon />,
  after: <CalendarIcon />,
  before: <CalendarIcon />,
  during: <CalendarIcon />,
};

/** Mail の検索の書き方に、演算子のアイコンを添えたもの (SearchBox の既定)。 */
const MAIL_GRAMMAR: SearchGrammar = {
  ...mailSearchGrammar,
  icons: operatorIcons,
};

/** 演算子のアイコン (別名は正規の演算子のもの)。 */
function grammarIcon(grammar: SearchGrammar, key: string): ReactNode {
  return grammar.icons?.[canonicalKey(grammar, key)];
}

/** 検索した語を、この端末の「最近の検索」に残す。 */
export function rememberSearch(
  text: string,
  grammar: SearchGrammar = MAIL_GRAMMAR,
) {
  if (normalizeQuery(text) === "") return;
  writeSearchHistory(
    addSearchHistory(readSearchHistory(grammar), text),
    grammar,
  );
}

type Props<T extends { text: string }> = {
  /** 検索欄の値。text が入力の全体 (Mail は探す範囲なども一緒に持つ)。 */
  value: T;
  onChange: (value: T) => void;
  /** Enter などで検索を確定した (入力が止まるのを待たずに、この語で検索する)。 */
  onSubmit: (text: string) => void;
  /** 検索欄に出す案内 (「すべてのアカウントから検索」など)。 */
  placeholder: string;
  /**
   * popup: 一覧の右上などに置く小さな検索欄。候補は欄の下に浮かべて出す (Web・デスクトップ)。
   * screen: スマホの検索画面。欄はアプリバーいっぱいに広げ、候補は欄の下の画面全体に出す。
   */
  variant: "popup" | "screen";
  /** 開いているメールの中を探す。メールを開いていなければ undefined。 */
  onFindInMessage?: (text: string) => void;
  /** screen のとき、戻るボタンで検索画面を閉じる。 */
  onClose?: () => void;
  /** screen のとき、検索画面を開いた直後に欄へ入力できるようにする。 */
  autoFocus?: boolean;
  className?: string;
  /** folder: の候補に出すフォルダ (全アカウント分) と、その持ち主のアカウント。 */
  folders?: {
    mailboxes: readonly MailboxSummary[];
    accounts: readonly Account[];
  };
  /** 検索の書き方 (演算子の定義)。省略すると Mail の書き方。 */
  grammar?: SearchGrammar;
  /** 入力欄の id (ショートカットキーで移るときに使う)。省略すると Mail の検索欄の id。 */
  inputId?: string;
  /**
   * 名前の候補 (grammar.nameKeys の演算子の値。Calendar のカレンダー名など)。folders より優先する。
   * query は入力中の値。
   */
  nameSuggestions?: (query: string) => FolderSuggestion[];
};

/**
 * 検索欄。入力中の語に合わせて、演算子 (from: など)、相手のアドレス、日付、最近の検索、
 * 開いているメールの中の検索を候補に出す (Discord の検索欄のような動き)。
 */
export function SearchBox<T extends { text: string }>({
  value,
  onChange,
  onSubmit,
  placeholder,
  variant,
  onFindInMessage,
  onClose,
  autoFocus,
  className,
  folders,
  grammar = MAIL_GRAMMAR,
  inputId = SEARCH_INPUT_ID,
  nameSuggestions,
}: Props<T>) {
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const rootRef = useRef<HTMLElement>(null);
  const { width, animate } = useSearchRoom(rootRef, variant === "popup");
  const room = width !== null;
  const panelRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  // 条件の並びが左右に隠れているか (端を薄くするため)。
  const [chipsOverflow, setChipsOverflow] = useState({
    start: false,
    end: false,
  });
  const [open, setOpen] = useState(false);
  const [caret, setCaret] = useState(value.text.length);
  const [active, setActive] = useState(-1);
  const [history, setHistory] = useState<string[]>([]);
  const [position, setPosition] = useState<{
    top: number;
    left: number;
    right: number;
  } | null>(null);
  /**
   * 検索欄の入力の全体。入力し終えた条件はチップにし、入力中の条件 (末尾の「from:…」) は
   * チップの中で値を入力する。欄 (input) には、入力中の条件の値か、条件以外の語を出す。
   */
  const full = value.text;
  /** 入力を、この書き方でチップなどに分ける。 */
  const splitInput = (input: string) =>
    splitSearchInput(input, SEARCH_GROUPING, grammar);
  const parts = splitInput(full);
  /**
   * 確定したチップをその場で編集しているとき (押すか、矢印キーで入ったとき)。
   * 編集中の値は検索の書き方として成り立たないこともあるので、入力の全体からは読み直さず、
   * ここに持つ。入力が外から変わったら (最近の検索を選んだなど) やめる。
   */
  const [inPlaceState, setInPlace] = useState<
    | (InPlaceDraft & {
        at: number;
        others: SearchChip[];
        rest: string;
        text: string;
      })
    | null
  >(null);
  const inPlace =
    inPlaceState && inPlaceState.text === full ? inPlaceState : null;
  const chips = inPlace ? inPlace.others : parts.chips;
  const rest = inPlace ? inPlace.rest : parts.rest;
  const editing = inPlace ? null : parts.editing;
  /** OR やかっこでつないでいる途中のまとまり (欄の手前に出す) と、その後ろで入力中の語。 */
  const openGroup = inPlace ? null : (parts.open ?? null);
  const tail = inPlace ? "" : (parts.tail ?? "");
  /** 欄 (input) に出す文字のうち、条件以外の語の部分。 */
  const words = openGroup ? tail : rest;
  const text = inPlace ? inPlace.value : editing ? editing.value : words;
  /** 欄 (input) を包むチップ。その場で編集しているチップか、末尾の入力中の条件。 */
  const slot = inPlace ?? editing;
  const token: InputToken = inPlace
    ? {
        start: 0,
        end: 0,
        negated: inPlace.negated,
        key: inPlace.key,
        value: inPlace.value.replace(/["“”]/gu, ""),
      }
    : editing
      ? {
          start: full.length - editing.prefix.length - editing.value.length,
          end: full.length,
          negated: editing.negated,
          key: editing.key,
          value: editing.value.replace(/["“”]/gu, ""),
        }
      : tokenAt(words, Math.min(caret, words.length));
  const screen = variant === "screen";

  const contactQuery = grammar.contactKeys.includes(token.key)
    ? token.value
    : token.key === "" && token.value.length >= 1
      ? token.value
      : null;
  const isFolderKey = grammar.nameKeys.includes(token.key);
  const folderOptions = useMemo(
    () =>
      isFolderKey && nameSuggestions
        ? nameSuggestions(token.value)
        : isFolderKey && folders
          ? folderSuggestions(
              folders.mailboxes,
              folders.accounts,
              token.value,
              8,
            )
          : [],
    [isFolderKey, folders, nameSuggestions, token.value],
  );
  const contacts = useSearchContacts(
    contactQuery ?? "",
    contactQuery === null ? 0 : token.key ? 8 : 4,
  );

  /** 欄にカーソルを置く (描画のあと)。 */
  const placeCaret = (position: number) => {
    setCaret(position);
    requestAnimationFrame(() => {
      const input = inputRef.current;
      if (!input) return;
      input.focus();
      input.setSelectionRange(position, position);
    });
  };
  /**
   * 入力の全体を置き換える。チップが増えたり減ったり、入力中の条件に入ったり出たりして
   * 欄の中身が入れ替わったときは、カーソルを欄の末尾に置く。
   */
  const apply = (next: string, nextCaret?: number) => {
    onChange({ ...value, text: next });
    const after = splitInput(next);
    const changed =
      after.chips.length !== chips.length ||
      after.editing?.key !== editing?.key ||
      (after.editing === null) !== (editing === null) ||
      (after.open?.raw ?? null) !== (openGroup?.raw ?? null);
    if (changed) placeCaret(inputView(after).length);
    else if (nextCaret !== undefined) placeCaret(nextCaret);
  };
  const setFull = (next: string) => {
    const after = splitInput(next);
    onChange({ ...value, text: next });
    placeCaret(inputView(after).length);
  };
  /** 欄の文字が変わった。入力中の条件の値なら、空白で区切った時点でチップにする。 */
  const setText = (next: string, nextCaret?: number) => {
    if (inPlace) {
      setInPlaceValue(next, nextCaret);
      return;
    }
    if (!editing) {
      apply(
        openGroup
          ? joinSearchInput({
              chips,
              rest,
              open: openGroup,
              tail: next,
              editing: null,
            })
          : joinSearchInput({ chips, rest: next, editing: null }),
        nextCaret,
      );
      return;
    }
    if (!hasOpenSpace(next)) {
      apply(
        joinSearchInput({
          chips,
          rest,
          open: openGroup,
          editing: { ...editing, value: next },
        }),
        nextCaret,
      );
      return;
    }
    // 値を入力し終えた。空白の後ろ (貼り付けた文字など) は、条件以外の語にする。
    const trimmed = next.trimStart();
    const space = trimmed.search(/\s/u);
    const head = space === -1 ? trimmed : trimmed.slice(0, space);
    const tail = space === -1 ? "" : trimmed.slice(space).trim();
    const base = joinSearchInput({
      chips,
      rest,
      open: openGroup,
      editing: null,
    });
    const spacer = base === "" || /\s$/u.test(base) ? "" : " ";
    const committed =
      head === "" ? base : `${base}${spacer}${editing.prefix}${head} `;
    apply(
      tail
        ? `${committed}${/\s$/u.test(committed) ? "" : " "}${tail}`
        : committed,
    );
  };
  const removeChip = (index: number) => {
    if (inPlace) {
      // その場で編集しているチップはそのままにして、ほかのチップを外す。
      const others = inPlace.others.filter((_, item) => item !== index);
      const at = index < inPlace.at ? inPlace.at - 1 : inPlace.at;
      const nextText = inPlaceText(others, at, inPlace, inPlace.rest);
      onChange({ ...value, text: nextText });
      setInPlace({ ...inPlace, others, at, text: nextText });
      return;
    }
    apply(
      joinSearchInput({
        chips: chips.filter((_, item) => item !== index),
        rest,
        open: openGroup,
        tail,
        editing,
      }),
      Math.min(caret, text.length),
    );
  };
  /**
   * いまの入力を、チップと条件以外の語に分け直す。入力中の条件は、値があれば確定し、
   * 空なら捨てる。その場で編集しているチップも元の位置に確定する。
   */
  const settledParts = (): { chips: SearchChip[]; rest: string } => {
    if (inPlace) return flattenParts(splitInput(inPlace.text));
    if (editing && editing.value.trim() !== "") {
      return flattenParts(splitInput(`${full} `));
    }
    return flattenParts(
      splitInput(
        joinSearchInput({ chips, rest, open: openGroup, tail, editing: null }),
      ),
    );
  };
  /** index 番目の確定したチップを、その場で編集する。 */
  const enterChip = (
    settled: { chips: SearchChip[]; rest: string },
    index: number,
    caretAt: "start" | "end",
  ) => {
    const target = settled.chips[index];
    const split = target && !target.items ? splitChipRaw(target.raw) : null;
    if (!target || !split) return;
    const others = settled.chips.filter((_, item) => item !== index);
    const draft: InPlaceDraft = {
      key: target.key,
      negated: target.negated,
      prefix: split.prefix,
      value: split.value,
    };
    const nextText = inPlaceText(others, index, draft, settled.rest);
    if (nextText !== full) onChange({ ...value, text: nextText });
    setInPlace({
      ...draft,
      at: index,
      others,
      rest: settled.rest,
      text: nextText,
    });
    placeCaret(caretAt === "end" ? split.value.length : 0);
  };
  /** 確定したチップを押したら、その場で値を直せるようにする。 */
  const editChip = (index: number) => {
    const settled = settledParts();
    // その場で編集しているチップがあれば、それを確定した後の位置に直す。
    const shift =
      inPlace &&
      index >= inPlace.at &&
      settled.chips.length > inPlace.others.length
        ? 1
        : 0;
    const target = settled.chips[index + shift];
    if (target?.items) {
      // OR やかっこのグループは、末尾へ移して、最後の語から入力し直せるようにする。
      setInPlace(null);
      const base = joinChips(
        settled.chips.filter((_, item) => item !== index + shift),
        settled.rest,
      );
      setFull(
        `${base}${base === "" || /\s$/u.test(base) ? "" : " "}${target.raw}`,
      );
    } else {
      enterChip(settled, index + shift, "end");
    }
    openPanel();
  };
  /**
   * その場での編集を終える。next: 次のチップへ、prev: 前のチップへ、
   * end: 普通の入力 (条件以外の語の末尾) へ、start: 普通の入力の先頭へ、none: フォーカスは動かさない。
   */
  const leaveChip = (to: "next" | "prev" | "end" | "start" | "none") => {
    if (!inPlace) return;
    const parts = splitInput(inPlace.text);
    const settled = flattenParts(parts);
    const kept = settled.chips.length > inPlace.others.length;
    if (to === "prev") {
      const index = editableIndex(settled.chips, inPlace.at - 1, -1);
      if (index >= 0) enterChip(settled, index, "end");
      return;
    }
    if (to === "next") {
      const index = editableIndex(
        settled.chips,
        kept ? inPlace.at + 1 : inPlace.at,
        1,
      );
      if (index >= 0) {
        enterChip(settled, index, "start");
        return;
      }
    }
    setInPlace(null);
    if (to === "none") {
      setCaret(inputView(parts).length);
      return;
    }
    placeCaret(to === "end" ? inputView(parts).length : 0);
  };
  /**
   * 条件の入力 (その場での編集か、末尾の入力中の条件) をやめて、普通の語の入力に戻る
   * (語の部分や欄の空いている所を押したとき)。値があれば条件を確定し、空なら捨てる。
   * at は語の中のカーソルの位置 (省略すると末尾)。
   */
  const leaveToText = (at?: number) => {
    if (inPlace) {
      leaveChip("end");
    } else if (editing) {
      setFull(joinSearchInput({ ...settledParts(), editing: null }));
    } else {
      return;
    }
    if (at !== undefined) placeCaret(at);
  };
  /** その場で編集しているチップの値が変わった。空白で区切ったら確定する。 */
  const setInPlaceValue = (next: string, nextCaret?: number) => {
    if (!inPlace) return;
    let draftValue = next;
    let nextRest = inPlace.rest;
    let done = false;
    if (hasOpenSpace(next)) {
      // 値を入力し終えた。空白の後ろ (貼り付けた文字など) は、条件以外の語にする。
      const trimmed = next.trimStart();
      const space = trimmed.search(/\s/u);
      draftValue = space === -1 ? trimmed : trimmed.slice(0, space);
      const tail = space === -1 ? "" : trimmed.slice(space).trim();
      if (tail) nextRest = nextRest ? `${nextRest} ${tail}` : tail;
      done = true;
    }
    const draft = { ...inPlace, value: draftValue, rest: nextRest };
    const nextText = inPlaceText(inPlace.others, inPlace.at, draft, nextRest);
    onChange({ ...value, text: nextText });
    if (done) {
      setInPlace(null);
      placeCaret(inputView(splitInput(nextText)).length);
      return;
    }
    setInPlace({ ...draft, text: nextText });
    if (nextCaret !== undefined) setCaret(nextCaret);
  };
  const replace = (target: InputToken, replacement: string) => {
    if (inPlace) {
      // その場で編集しているチップの値を、選んだ候補にして確定する。
      const split = splitChipRaw(replacement);
      const draft = split
        ? { ...inPlace, prefix: split.prefix, value: split.value }
        : { ...inPlace, value: "" };
      const nextRest = split
        ? inPlace.rest
        : [inPlace.rest, replacement].filter(Boolean).join(" ");
      const nextText = inPlaceText(inPlace.others, inPlace.at, draft, nextRest);
      onChange({ ...value, text: nextText });
      setInPlace(null);
      placeCaret(inputView(splitInput(nextText)).length);
      return;
    }
    if (editing) {
      apply(replaceToken(full, target, replacement).text);
      return;
    }
    const result = replaceToken(words, target, replacement);
    apply(
      openGroup
        ? joinSearchInput({
            chips,
            rest,
            open: openGroup,
            tail: result.text,
            editing: null,
          })
        : joinSearchInput({ chips, rest: result.text, editing: null }),
      result.caret,
    );
  };
  const submit = (query = full) => {
    rememberSearch(query, grammar);
    setHistory(readSearchHistory(grammar));
    setOpen(false);
    onSubmit(query);
    // スマホでは、画面のキーボードを閉じて結果を見せる。
    if (screen) inputRef.current?.blur();
  };

  const sections = buildSections({
    grammar,
    text: full,
    token,
    contacts: contactQuery === null ? [] : contacts,
    folders: folderOptions,
    history,
    onFindInMessage: onFindInMessage
      ? (query) => {
          setOpen(false);
          onFindInMessage(query);
        }
      : undefined,
    replace,
    runHistory: (query) => {
      setFull(query);
      submit(query);
    },
    removeHistory: (query) => {
      const next = removeSearchHistory(readSearchHistory(grammar), query);
      writeSearchHistory(next, grammar);
      setHistory(next);
    },
    clearHistory: () => {
      writeSearchHistory([], grammar);
      setHistory([]);
    },
  });
  const items = sections.flatMap((section) => section.items);
  const dateKey = grammar.dateKeys.includes(token.key) ? token.key : null;
  const showPanel = open && (items.length > 0 || dateKey !== null);

  // 入力中の語が変わったら、候補の選択を戻す。演算子の値の候補は、最初の行を選んでおく。
  const tokenKey = `${token.start}:${token.key}:${token.value}`;
  const prefersFirst =
    token.key !== "" &&
    (grammar.contactKeys.includes(token.key) ||
      valueSpecOf(grammar, token.key) !== undefined);
  const [shownToken, setShownToken] = useState(tokenKey);
  if (shownToken !== tokenKey) {
    setShownToken(tokenKey);
    setActive(prefersFirst ? 0 : -1);
  }
  const activeIndex = active >= items.length ? -1 : active;

  // 候補を欄の下に置く。欄の幅が変わる (フォーカスで広がる) ときも追いかける。
  useLayoutEffect(() => {
    if (!open) return;
    const wrapper = wrapperRef.current;
    if (!wrapper) return;
    const update = () => {
      const rect = wrapper.getBoundingClientRect();
      setPosition({
        top: rect.bottom,
        left: rect.left,
        right: window.innerWidth - rect.right,
      });
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(wrapper);
    window.addEventListener("resize", update);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [open]);

  // 欄と候補の外を押したら閉じる。
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node;
      if (
        wrapperRef.current?.contains(target) ||
        panelRef.current?.contains(target)
      ) {
        return;
      }
      setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () =>
      document.removeEventListener("pointerdown", onPointerDown, true);
  }, [open]);

  // 欄 (チップと入力欄) は全体で横にスクロールする。入力すると、カーソルのある入力欄が
  // 見えるところまで送る (input の中のスクロールは、外側の枠までは動かさないため)。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 入力が変わったときだけ動かす
  useEffect(() => {
    const scroller = scrollRef.current;
    const input = inputRef.current;
    if (!scroller) return;
    if (input && document.activeElement === input) revealInput(scroller, input);
    measureChips(scroller);
  }, [full, chips.length]);

  // 欄の幅が変わったときも、端の薄さを付け直す。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 初めに一度だけ付ける
  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => measureChips(scroller));
    observer.observe(scroller);
    return () => observer.disconnect();
  }, []);

  /** 入力欄 (のカーソルの辺り) が見えるよう、欄を横に送る。 */
  function revealInput(scroller: HTMLElement, input: HTMLInputElement) {
    const view = scroller.getBoundingClientRect();
    const box = input.getBoundingClientRect();
    // 入力欄の中のカーソルの位置は測れないので、末尾にあるときは欄の右端、それ以外は左端を見せる。
    const atEnd =
      (input.selectionEnd ?? input.value.length) >= input.value.length;
    if (atEnd && box.right > view.right) {
      scroller.scrollLeft += box.right - view.right;
    } else if (box.left < view.left) {
      scroller.scrollLeft -= view.left - box.left;
    }
  }

  function measureChips(list: HTMLElement) {
    const start = list.scrollLeft > 1;
    const end = list.scrollLeft + list.clientWidth < list.scrollWidth - 1;
    setChipsOverflow((prev) =>
      prev.start === start && prev.end === end ? prev : { start, end },
    );
  }

  // 選んでいる候補が見えるようにする。
  useEffect(() => {
    if (activeIndex < 0) return;
    document
      .getElementById(`${id}-option-${activeIndex}`)
      ?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, id]);

  useEffect(() => {
    if (!autoFocus) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, [autoFocus]);

  const openPanel = () => {
    setHistory(readSearchHistory(grammar));
    setOpen(true);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (isImeKey(event.nativeEvent)) return;
    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!open) {
          openPanel();
          return;
        }
        if (items.length === 0) return;
        const step = event.key === "ArrowDown" ? 1 : -1;
        setActive((current) => {
          const from = current >= items.length ? -1 : current;
          const next = from + step;
          return next < -1
            ? items.length - 1
            : next >= items.length
              ? -1
              : next;
        });
        return;
      }
      case "Enter": {
        event.preventDefault();
        const item = showPanel ? items[activeIndex] : undefined;
        if (item) {
          item.apply();
          return;
        }
        if (inPlace) {
          setInPlace(null);
          submit();
          return;
        }
        // 入力中の条件は、チップにしてから検索する。
        if (editing && editing.value.trim() !== "") {
          const committed = `${full} `;
          apply(committed);
          submit(committed);
          return;
        }
        submit();
        return;
      }
      case "Tab": {
        const item = showPanel ? items[activeIndex] : undefined;
        if (!item) return;
        event.preventDefault();
        item.apply();
        return;
      }
      case "Delete": {
        // 選んでいる最近の検索を消す (ブラウザーの候補と同じ操作)。
        const item = showPanel ? items[activeIndex] : undefined;
        if (!item?.remove) return;
        event.preventDefault();
        item.remove();
        return;
      }
      case "ArrowLeft":
      case "ArrowRight": {
        // 欄の端で押したキーは欄の中で止める (Android では止めないとフォーカスが外へ移り、
        // 検索欄が閉じる)。隣のチップへ移るときは、下で改めてカーソルを置く。
        keepEdgeArrowKey(event);
        // カーソルが欄の端にあれば、隣のチップの中へ移る。
        if (event.shiftKey || event.altKey || event.metaKey || event.ctrlKey) {
          return;
        }
        const input = event.currentTarget;
        if (input.selectionStart !== input.selectionEnd) return;
        const at = input.selectionStart ?? 0;
        if (event.key === "ArrowRight") {
          if (!inPlace || at < input.value.length) return;
          event.preventDefault();
          leaveChip("next");
          return;
        }
        if (at !== 0) return;
        if (inPlace) {
          if (editableIndex(inPlace.others, inPlace.at - 1, -1) < 0) return;
          event.preventDefault();
          leaveChip("prev");
          return;
        }
        if (editing || openGroup) {
          const settled = settledParts();
          if (editing && !openGroup && rest !== "") {
            // 入力中の条件を確定し、条件以外の語の末尾へ戻る。
            event.preventDefault();
            setFull(joinSearchInput({ ...settled, editing: null }));
            return;
          }
          const index = editableIndex(
            settled.chips,
            settled.chips.length - 1,
            -1,
          );
          if (index >= 0) {
            event.preventDefault();
            enterChip(settled, index, "end");
          } else if (editing) {
            event.preventDefault();
            setFull(joinSearchInput({ ...settled, editing: null }));
          }
          return;
        }
        {
          const index = editableIndex(chips, chips.length - 1, -1);
          if (index < 0) return;
          event.preventDefault();
          enterChip(settledParts(), index, "end");
        }
        return;
      }
      case "Backspace": {
        const input = event.currentTarget;
        if (input.selectionStart !== 0 || input.selectionEnd !== 0) return;
        if (inPlace) {
          // 値を消し終えたチップで押したら、チップごと消して前へ移る。
          if (inPlace.value !== "") return;
          event.preventDefault();
          leaveChip(
            editableIndex(inPlace.others, inPlace.at - 1, -1) >= 0
              ? "prev"
              : "start",
          );
          return;
        }
        if (editing) {
          // 値の無い条件で押したら、条件をやめて普通の入力に戻る。
          if (editing.value !== "") return;
          event.preventDefault();
          apply(
            joinSearchInput({
              chips,
              rest,
              open: openGroup,
              tail: "",
              editing: null,
            }),
          );
          return;
        }
        if (openGroup) {
          // つないでいる途中のまとまりの最後の語 (OR など) を、もう一度入力できるようにする。
          if (tail !== "") return;
          event.preventDefault();
          const base = joinChips(chips, rest);
          apply(
            `${base}${base === "" || /\s$/u.test(base) ? "" : " "}${openGroup.raw}`,
          );
          return;
        }
        const last = chips[chips.length - 1];
        if (!last) return;
        event.preventDefault();
        if (rest === "") {
          // 直前のチップの値を、もう一度入力できるようにする。
          apply(`${joinChips(chips.slice(0, -1), "")}${last.raw}`);
        } else {
          removeChip(chips.length - 1);
        }
        return;
      }
      case "Escape": {
        if (showPanel && !screen) {
          event.preventDefault();
          setOpen(false);
          return;
        }
        if (inPlace) {
          event.preventDefault();
          leaveChip("end");
          return;
        }
        // 入力があれば消し、無ければ検索欄から抜ける。
        if (full) setFull("");
        else if (screen) onClose?.();
        else event.currentTarget.blur();
        return;
      }
    }
  };

  const panel =
    showPanel && position
      ? createPortal(
          // biome-ignore lint/a11y/noStaticElementInteractions: 押してもフォーカスを欄に残すためだけの処理
          <div
            ref={panelRef}
            id={`${id}-panel`}
            // 押しても欄からフォーカスを外さない (入力を続けられるように)。カレンダーは除く。
            onMouseDown={(event) => {
              if (
                !(event.target as HTMLElement).closest("[data-search-calendar]")
              ) {
                event.preventDefault();
              }
            }}
            style={
              screen
                ? { top: position.top }
                : {
                    top: position.top + 6,
                    // 検索欄の左右の端にそろえる。欄が狭すぎるときだけ、右端にそろえて広げる。
                    right: Math.max(8, position.right),
                    width: Math.max(
                      PANEL_MIN_WIDTH,
                      window.innerWidth - position.left - position.right,
                    ),
                  }
            }
            className={cn(
              "fixed z-50 flex flex-col overflow-y-auto overscroll-contain bg-popover text-popover-foreground",
              screen
                ? "inset-x-0 bottom-0 border-t pb-[env(safe-area-inset-bottom)]"
                : "max-h-[min(32rem,calc(100dvh-var(--titlebar-height)-6rem))] max-w-[calc(100vw-1rem)] rounded-lg border shadow-lg",
            )}
          >
            {dateKey && (
              <div className="flex flex-col border-b" data-search-calendar="">
                <p className="px-3 pt-3 font-medium text-muted-foreground text-xs">
                  {grammar.dateTitles[canonicalKey(grammar, dateKey)]}
                </p>
                <Calendar
                  mode="single"
                  locale={ja}
                  selected={parseDateValue(token.value)}
                  defaultMonth={parseDateValue(token.value)}
                  onSelect={(date) => {
                    if (!date) return;
                    replace(
                      token,
                      `${token.negated ? "-" : ""}${token.key}:${formatDateValue(date)}`,
                    );
                  }}
                  className="mx-auto bg-transparent"
                />
              </div>
            )}
            <div role="listbox" id={`${id}-listbox`} aria-label="検索の候補">
              {(() => {
                let index = 0;
                return sections.map((section) => (
                  // biome-ignore lint/a11y/useSemanticElements: listbox の中のまとまり
                  <div
                    key={section.title}
                    role="group"
                    aria-label={section.title}
                    className="flex flex-col py-1.5"
                  >
                    <div className="flex items-center justify-between px-3 py-1">
                      <span className="font-medium text-muted-foreground text-xs">
                        {section.title}
                      </span>
                      {section.action}
                    </div>
                    {section.items.map((item) => {
                      const itemIndex = index++;
                      return (
                        // biome-ignore lint/a11y/useFocusableInteractive: フォーカスは欄に置いたまま、aria-activedescendant で選ぶ
                        // biome-ignore lint/a11y/useKeyWithClickEvents: キーボードでは欄の矢印キーと Enter で選ぶ
                        <div
                          key={item.id}
                          id={`${id}-option-${itemIndex}`}
                          role="option"
                          aria-label={item.ariaLabel}
                          aria-selected={itemIndex === activeIndex}
                          onClick={item.apply}
                          onPointerMove={() => setActive(itemIndex)}
                          className={cn(
                            "mx-1.5 flex min-h-9 cursor-default items-center gap-2.5 rounded-md px-2 py-1.5 text-sm pointer-coarse:min-h-11 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-muted-foreground",
                            itemIndex === activeIndex &&
                              "bg-accent text-accent-foreground",
                          )}
                        >
                          {item.icon}
                          <span className="min-w-0 flex-1 truncate">
                            {item.label}
                          </span>
                          {item.detail && (
                            <span className="shrink-0 truncate text-muted-foreground text-xs">
                              {item.detail}
                            </span>
                          )}
                          {item.remove && (
                            <Hint label="最近の検索から削除" shortcut="Delete">
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`「${item.id.slice("history-".length)}」を最近の検索から削除`}
                                onClick={(event) => {
                                  event.stopPropagation();
                                  item.remove?.();
                                }}
                                className="-my-1 -mr-1 shrink-0"
                              >
                                <XIcon />
                              </Button>
                            </Hint>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ));
              })()}
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <search
      ref={rootRef}
      className={searchRootClass(screen, className, room, animate)}
      style={width === null ? undefined : { width }}
    >
      <div
        ref={wrapperRef}
        data-room={room ? "" : undefined}
        className={searchWrapperClass(screen, room)}
      >
        {screen && <SearchBackButton onClick={onClose} />}
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 欄の余白 (チップの横など) を押しても入力できるようにするだけ */}
        <div
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest("button, input")) return;
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className={searchFrameClass(screen)}
        >
          {!screen && <SearchFieldIcon />}
          {/* チップと入力欄は、ひとまとまりで横にスクロールする。 */}
          {/* biome-ignore lint/a11y/noStaticElementInteractions: 空いている所を押したら語の入力に戻るだけ (キーボードでは ← → で移れる) */}
          <div
            ref={scrollRef}
            onScroll={(event) => measureChips(event.currentTarget)}
            // 条件を入力している間に欄の空いている所を押したら、普通の語の入力に戻る。
            onMouseDown={(event) => {
              if (event.target !== event.currentTarget || !slot) return;
              event.preventDefault();
              leaveToText();
            }}
            data-scrollbar-hidden=""
            className={cn(
              "flex h-full min-w-0 flex-1 items-center gap-1.5 overflow-x-auto overflow-y-hidden overscroll-x-contain",
              // 隠れている側の端は、欄の端で切れて見えないよう薄くする。
              chipsOverflow.start &&
                chipsOverflow.end &&
                "[mask-image:linear-gradient(to_right,transparent,#000_1rem,#000_calc(100%-1rem),transparent)]",
              chipsOverflow.start &&
                !chipsOverflow.end &&
                "[mask-image:linear-gradient(to_right,transparent,#000_1rem)]",
              !chipsOverflow.start &&
                chipsOverflow.end &&
                "[mask-image:linear-gradient(to_right,#000_calc(100%-1rem),transparent)]",
            )}
          >
            {chips.length > 0 && (
              <ul
                aria-label="検索の条件"
                className={cn(
                  // チップは欄 (スクロールする枠) の中に直接並べる。その場で編集しているチップの
                  // 欄 (input) は、order でチップの間に置く (欄を作り直すとフォーカスが外れるため)。
                  "contents",
                  // 虫めがねだけの狭い表示では、広げている間だけ出す。
                  !screen &&
                    "hidden group-focus-within/search:contents group-data-[room]/search:contents @3xl/pane:contents",
                )}
              >
                {chips.map((chip, index) => {
                  const order =
                    inPlace && index >= inPlace.at ? index + 1 : index;
                  if (chip.items) {
                    const description = groupDescription(chip.items, grammar);
                    return (
                      <li
                        key={`${index}:${chip.raw}`}
                        className={groupClass(screen)}
                        style={{ order }}
                      >
                        <button
                          type="button"
                          onMouseDown={(event) => event.preventDefault()}
                          aria-label={`${description} を編集`}
                          onClick={() => editChip(index)}
                          className="-ml-1 flex min-w-0 cursor-pointer items-center gap-1 self-stretch rounded-sm pl-1 outline-none transition-colors hover:bg-current/5 focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          <GroupItems
                            items={chip.items}
                            screen={screen}
                            grammar={grammar}
                          />
                        </button>
                        <button
                          type="button"
                          aria-label={`${description} を外す`}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => removeChip(index)}
                          className={removeButtonClass(screen)}
                        >
                          <XIcon />
                        </button>
                      </li>
                    );
                  }
                  const { label, value: chipValue } = chipLabel(chip, grammar);
                  return (
                    <li
                      // 同じ条件を 2 回書くこともあるので、位置も含める。
                      key={`${index}:${chip.raw}`}
                      className={chipClass(chip.negated, screen, false)}
                      style={{ order }}
                    >
                      <button
                        type="button"
                        // 欄からフォーカスを外さない (その場での編集を続けたまま切り替える)。
                        onMouseDown={(event) => event.preventDefault()}
                        aria-label={`${chip.negated ? "除外の条件 " : ""}${label} ${chipValue} を編集`}
                        onClick={() => editChip(index)}
                        className="-ml-1 flex min-w-0 cursor-pointer items-center gap-1 self-stretch rounded-sm pl-1 outline-none transition-colors hover:bg-current/5 focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <ChipHead
                          chipKey={chip.key}
                          label={label}
                          negated={chip.negated}
                          grammar={grammar}
                        />
                        <span
                          className={cn(
                            "truncate font-semibold",
                            screen ? "max-w-32" : "max-w-28",
                          )}
                        >
                          {chipValue}
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label={`${chip.negated ? "除外の条件 " : ""}${label} ${chipValue} を外す`}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => removeChip(index)}
                        className={removeButtonClass(screen)}
                      >
                        <XIcon />
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
            {(editing || inPlace || openGroup) && rest !== "" && (
              // biome-ignore lint/a11y/noStaticElementInteractions: 押した位置で語の入力に戻るだけ (キーボードでは ← → で移れる)
              <span
                style={{ order: SLOT_ORDER - 2 }}
                // 押したら、条件の入力をやめて、押した位置から語を編集する。
                onMouseDown={(event) => {
                  if (!slot) return;
                  event.preventDefault();
                  leaveToText(textOffsetAt(event.clientX, event.clientY));
                }}
                className={cn(
                  "shrink-0 cursor-text whitespace-pre",
                  screen ? "text-base" : "text-sm",
                  !screen &&
                    "hidden group-focus-within/search:inline group-data-[room]/search:inline @3xl/pane:inline",
                )}
              >
                {rest}
              </span>
            )}
            {openGroup && (
              // OR やかっこでつないでいる途中のまとまり。この後ろの欄で、続きを入力する。
              <span
                style={{ order: SLOT_ORDER - 1 }}
                className={cn(
                  "flex shrink-0 items-center gap-1",
                  !screen &&
                    "hidden group-focus-within/search:flex group-data-[room]/search:flex @3xl/pane:flex",
                )}
              >
                <GroupItems
                  items={openGroup.items}
                  screen={screen}
                  grammar={grammar}
                />
              </span>
            )}
            {/* 入力中の条件は、欄 (input) ごとチップに包む。欄は作り直さない (フォーカスを保つ) よう、
              包みは常に置き、入力中でなければ display: contents にする。 */}
            <span
              style={{ order: inPlace ? inPlace.at : SLOT_ORDER }}
              className={
                slot
                  ? cn(
                      chipClass(slot.negated, screen, true),
                      !screen &&
                        "hidden group-focus-within/search:flex group-data-[room]/search:flex @3xl/pane:flex",
                    )
                  : "contents"
              }
            >
              {slot && (
                <ChipHead
                  chipKey={slot.key}
                  label={
                    chipLabel(
                      {
                        raw: "",
                        key: slot.key,
                        value: "",
                        negated: slot.negated,
                      },
                      grammar,
                    ).label
                  }
                  negated={slot.negated}
                  grammar={grammar}
                />
              )}
              <input
                ref={inputRef}
                id={inputId}
                type="text"
                role="combobox"
                aria-expanded={showPanel}
                aria-controls={`${id}-listbox`}
                aria-autocomplete="list"
                aria-activedescendant={
                  showPanel && activeIndex >= 0
                    ? `${id}-option-${activeIndex}`
                    : undefined
                }
                enterKeyHint="search"
                autoComplete="off"
                spellCheck={false}
                aria-label={grammar.inputLabel}
                style={{ order: SLOT_ORDER }}
                placeholder={
                  slot
                    ? (grammar.operators.find(
                        (operator) =>
                          operator.key === slot.key ||
                          operator.exampleAliases?.includes(slot.key),
                      )?.example ?? "")
                    : chips.length > 0 || openGroup
                      ? undefined
                      : placeholder
                }
                value={text}
                onChange={(event) =>
                  setText(
                    event.target.value,
                    event.target.selectionStart ?? event.target.value.length,
                  )
                }
                onSelect={(event) =>
                  setCaret(event.currentTarget.selectionStart ?? text.length)
                }
                onFocus={() => {
                  if (!open) openPanel();
                }}
                onClick={() => {
                  if (!open) openPanel();
                }}
                onBlur={(event) => {
                  if (inPlace) leaveChip("none");
                  // 候補 (カレンダーなど) へ移ったときは閉じない。
                  if (panelRef.current?.contains(event.relatedTarget as Node))
                    return;
                  setOpen(false);
                  // 値を入れていない条件 (「-body:」だけなど) は、欄を離れたら外す
                  // (狭い欄に中身の無いチップが残らないように)。
                  if (editing && editing.value.trim() === "") {
                    onChange({
                      ...value,
                      text: joinSearchInput({ ...parts, editing: null }),
                    });
                  }
                  // 欄を離れたら、先頭の条件から見えるように戻す。
                  if (scrollRef.current) scrollRef.current.scrollLeft = 0;
                }}
                onKeyDown={onKeyDown}
                className={cn(
                  "bg-transparent outline-none placeholder:text-muted-foreground",
                  // 入力中のチップの中ではチップと同じ大きさにする。スマホは iOS が 16px 未満の欄で
                  // 画面を拡大してしまうので、text-base のまま。
                  screen ? "text-base" : slot ? "text-xs" : "text-sm",
                  slot
                    ? // 入力中の条件のチップの中の欄。中身の幅に合わせる (対応していないブラウザーでは広がる)。
                      cn(
                        "field-sizing-content min-w-[2ch] max-w-48 flex-none rounded-sm bg-background/85 font-semibold text-inherit shadow-xs ring-1 ring-current/10 placeholder:font-normal placeholder:text-current/45 dark:bg-background/60",
                        // 値を入れる部分は、チップの中で背景を変えて欄だとわかるようにする。
                        screen ? "h-6 px-1.5" : "h-4.5 px-1",
                      )
                    : cn(
                        "h-full w-full flex-1",
                        screen ? "min-w-24" : "min-w-20",
                      ),
                )}
              />
            </span>
          </div>
          {full && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label="入力をクリア"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setFull("");
                openPanel();
              }}
              className={cn(
                "ml-auto shrink-0",
                // 虫めがねだけの狭い表示では、広げている間だけ出す。
                !screen && SEARCH_EXPANDED_ONLY,
              )}
            >
              <XIcon />
            </Button>
          )}
        </div>
      </div>
      {panel}
    </search>
  );
}

/** 候補の欄の最小の幅 (検索欄がこれより狭いときは、右端にそろえてこの幅にする)。 */
const PANEL_MIN_WIDTH = 288;

/** 末尾の入力欄 (と条件以外の語) の並び順。チップ (0, 1, 2…) より後ろに置く。 */
const SLOT_ORDER = 10000;

/** 画面の位置にある文字の、その文字の並び (テキスト) の中での位置。測れなければ undefined。 */
function textOffsetAt(x: number, y: number): number | undefined {
  const doc = document as Document & {
    caretPositionFromPoint?: (
      x: number,
      y: number,
    ) => { offset: number } | null;
  };
  if (doc.caretPositionFromPoint) {
    return doc.caretPositionFromPoint(x, y)?.offset;
  }
  return document.caretRangeFromPoint?.(x, y)?.startOffset;
}

/** 欄 (input) に出す文字 (入力中の条件の値か、条件以外の語)。 */
function inputView(parts: SearchInputParts): string {
  if (parts.editing) return parts.editing.value;
  return parts.open ? (parts.tail ?? "") : parts.rest;
}

/** チップ以外 (つないでいる途中のまとまりも) を、条件以外の語としてまとめる。 */
function flattenParts(parts: SearchInputParts): {
  chips: SearchChip[];
  rest: string;
} {
  return {
    chips: parts.chips,
    rest: joinSearchInput({ ...parts, chips: [], editing: null }),
  };
}

/** from から step の向きに探した、その場で編集できる (グループではない) チップの位置。無ければ -1。 */
function editableIndex(
  chips: readonly SearchChip[],
  from: number,
  step: 1 | -1,
): number {
  for (let index = from; index >= 0 && index < chips.length; index += step) {
    if (!chips[index]?.items) return index;
  }
  return -1;
}

/**
 * 条件のチップの見た目。条件はブランドの藍色、除外 (-from: など) は赤みのある色にし、
 * 入力中のチップは縁を濃くして、いま値を入れている場所だと分かるようにする。
 */
function chipClass(negated: boolean, screen: boolean, editing: boolean) {
  return cn(
    "flex shrink-0 items-center gap-1 rounded-md pl-1.5 ring-1 ring-inset transition-colors",
    screen ? "h-8 pr-1 text-sm" : "h-6 pr-0.5 text-xs",
    editing && (screen ? "pr-1" : "pr-0.5"),
    negated
      ? cn(
          "bg-rose-500/10 text-rose-950 ring-rose-500/20 dark:bg-rose-400/15 dark:text-rose-50 dark:ring-rose-400/25",
          editing && "bg-rose-500/15 ring-rose-500/50 dark:ring-rose-400/60",
        )
      : cn(
          "bg-indigo-500/10 text-indigo-950 ring-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-50 dark:ring-indigo-400/25",
          editing &&
            "bg-indigo-500/15 ring-indigo-500/50 dark:ring-indigo-400/60",
        ),
  );
}

/** チップの × (外す) ボタン。 */
function removeButtonClass(screen: boolean) {
  return cn(
    "relative flex shrink-0 items-center justify-center rounded-sm opacity-60 outline-none transition after:absolute after:-inset-1 hover:bg-current/10 hover:opacity-100 focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:after:-inset-2.5",
    // 押せる範囲の右側はチップの端で止める (はみ出すと並びの幅が伸び、余白ができる)。
    screen
      ? "size-5 [&_svg]:size-3.5 after:-right-1 pointer-coarse:after:-right-1"
      : "size-4 [&_svg]:size-3 after:-right-0.5 pointer-coarse:after:-right-0.5",
  );
}

/** OR やかっこでまとめたグループのチップ。中の条件 (小さなチップ) と区別できるよう、無彩色の枠にする。 */
function groupClass(screen: boolean) {
  return cn(
    "flex shrink-0 items-center gap-1 rounded-md bg-muted/60 pl-1 ring-1 ring-border ring-inset",
    screen ? "h-8 pr-1 text-sm" : "h-6 pr-0.5 text-xs",
  );
}

/** グループの読み上げ用の説明 (「差出人 a または 差出人 b」など)。 */
function groupDescription(
  items: readonly GroupItem[],
  grammar: SearchGrammar,
): string {
  return items
    .map((item) => {
      if (item.kind === "or") return "または";
      if (item.kind === "text") {
        if (item.text.startsWith("-")) return "次を除く (";
        return item.text;
      }
      const { label, value } = chipLabel(item.chip, grammar);
      return `${item.chip.negated ? "除外 " : ""}${label} ${value}`;
    })
    .join(" ");
}

/** グループの中身。条件は小さなチップ、OR とかっこは文字で、入力の順に並べる。 */
function GroupItems({
  items,
  screen,
  grammar,
}: {
  items: readonly GroupItem[];
  screen: boolean;
  grammar: SearchGrammar;
}) {
  return (
    <>
      {items.map((item, index) => {
        const key = `${index}`;
        if (item.kind === "or") {
          return (
            <span
              key={key}
              className="shrink-0 font-semibold text-[0.625rem] text-muted-foreground tracking-wide"
            >
              OR
            </span>
          );
        }
        if (item.kind === "text") {
          const negated = item.text.startsWith("-");
          const isParen = /^-?[()]+$/u.test(item.text);
          return (
            <span
              key={key}
              className={cn(
                "flex shrink-0 items-center gap-1 whitespace-pre",
                isParen && "font-medium text-muted-foreground",
              )}
            >
              {negated && (
                <span className="rounded-sm bg-rose-500/15 px-1 font-semibold text-[0.625rem] text-rose-700 leading-4 dark:bg-rose-400/20 dark:text-rose-300">
                  除外
                </span>
              )}
              {negated ? item.text.slice(1) : item.text}
            </span>
          );
        }
        const { label, value } = chipLabel(item.chip, grammar);
        return (
          <span
            key={key}
            className={cn(
              chipClass(item.chip.negated, screen, false),
              "gap-0.5 rounded-sm px-1",
              screen ? "h-6" : "h-4.5 text-[0.6875rem]",
            )}
          >
            <ChipHead
              chipKey={item.chip.key}
              label={label}
              negated={item.chip.negated}
              grammar={grammar}
            />
            <span
              className={cn(
                "truncate font-semibold",
                screen ? "max-w-28" : "max-w-24",
              )}
            >
              {value}
            </span>
          </span>
        );
      })}
    </>
  );
}

/** チップの頭 (アイコンと条件の名前)。値と見分けられるよう、色を薄くして細めの字にする。 */
/**
 * 最近の検索の 1 件。条件は検索欄と同じ見た目のチップ (押せない表示用。× は無い) にし、
 * 条件以外の語はそのままの文字で、検索欄と同じく「チップが先、語が後」に並べる。
 * 長いときは 1 行のまま右を切る。条件が無ければ、文字だけを出す。
 */
function HistoryLabel({
  text,
  grammar,
}: {
  text: string;
  grammar: SearchGrammar;
}) {
  // 末尾の語も入力し終えたものとしてチップにするため、空白を足して分ける。
  const { chips, rest } = splitChips(`${text} `, SEARCH_GROUPING, grammar);
  if (chips.length === 0) return text;
  const words = rest.trim();
  return (
    <span className="flex min-w-0 items-center gap-1.5 overflow-hidden whitespace-nowrap">
      {chips.map((chip, index) => {
        const { label, value } = chipLabel(chip, grammar);
        return (
          <span
            key={`${index}:${chip.raw}`}
            className={cn(chipClass(chip.negated, false, false), "pr-1.5")}
          >
            <ChipHead
              chipKey={chip.key}
              label={label}
              negated={chip.negated}
              grammar={grammar}
            />
            <span className="max-w-28 truncate font-semibold">{value}</span>
          </span>
        );
      })}
      {words && <span className="shrink-0">{words}</span>}
    </span>
  );
}

function ChipHead({
  chipKey,
  label,
  negated,
  grammar,
}: {
  chipKey: string;
  label: string;
  negated: boolean;
  grammar: SearchGrammar;
}) {
  return (
    <span
      className={cn(
        "flex shrink-0 items-center gap-1 font-medium [&_svg]:size-3.5 [&_svg]:shrink-0",
        negated
          ? "text-rose-700 dark:text-rose-300"
          : "text-indigo-700 dark:text-indigo-300",
      )}
    >
      {grammarIcon(grammar, chipKey)}
      {negated && (
        <span className="rounded-sm bg-rose-500/15 px-1 font-semibold text-[0.625rem] leading-4 dark:bg-rose-400/20">
          除外
        </span>
      )}
      {label}
    </span>
  );
}

function buildSections({
  grammar,
  text,
  token,
  contacts,
  folders,
  history,
  onFindInMessage,
  replace,
  runHistory,
  removeHistory,
  clearHistory,
}: {
  grammar: SearchGrammar;
  text: string;
  token: InputToken;
  contacts: ContactSuggestion[];
  folders: FolderSuggestion[];
  history: string[];
  onFindInMessage: ((query: string) => void) | undefined;
  replace: (token: InputToken, replacement: string) => void;
  runHistory: (query: string) => void;
  removeHistory: (query: string) => void;
  clearHistory: () => void;
}): Section[] {
  const sections: Section[] = [];
  const query = normalizeQuery(completeQuery(text));
  const sign = token.negated ? "-" : "";

  // 演算子の値を入力している間は、その候補を優先する (メールの中の検索は出さない)。
  // メールの中では、演算子 (from: など) と除外の語 (-語) を除いた語をそのまま探す。
  const findText = query
    .split(" ")
    .filter((word) => !/^-|^[a-z]+[:：]/iu.test(word) && word !== "OR")
    .join(" ")
    .replace(/["“”()]/gu, "")
    .trim();
  if (onFindInMessage && findText !== "" && token.key === "") {
    sections.push({
      title: "開いているメール",
      items: [
        {
          id: "find",
          icon: <FileSearchIcon />,
          label: (
            <>
              このメールの中で「
              <strong className="font-semibold">{findText}</strong>」を探す
            </>
          ),
          apply: () => onFindInMessage(findText),
        },
      ],
    });
  }

  const contactItem = (
    contact: ContactSuggestion,
    key: string,
    prefix: string,
  ): Suggestion => ({
    id: `contact-${key}-${contact.address}`,
    icon: grammarIcon(grammar, key),
    label: (
      <>
        <span className="text-muted-foreground">{prefix}</span>
        {contact.name ? (
          <>
            {contact.name}{" "}
            <span className="text-muted-foreground">{contact.address}</span>
          </>
        ) : (
          contact.address
        )}
      </>
    ),
    apply: () => replace(token, `${sign}${key}:${contact.address}`),
  });

  if (grammar.contactKeys.includes(token.key)) {
    if (contacts.length > 0) {
      sections.push({
        title: grammar.contactTitles[canonicalKey(grammar, token.key)] ?? "",
        items: contacts.map((contact) => contactItem(contact, token.key, "")),
      });
    }
    return sections;
  }

  if (grammar.nameKeys.includes(token.key)) {
    if (folders.length > 0) {
      sections.push({
        title: grammar.nameTitle,
        items: folders.map((folder) => ({
          id: `folder-${folder.label}`,
          icon: grammarIcon(grammar, token.key),
          label: folder.label,
          detail: folder.detail,
          apply: () =>
            replace(token, `${sign}${token.key}:${quoteValue(folder.label)}`),
        })),
      });
    }
    return sections;
  }

  const values = valueSpecOf(grammar, token.key)?.options;
  if (values) {
    const items = values
      .filter((item) => item.value.startsWith(token.value.toLowerCase()))
      .map((item) => ({
        id: `value-${item.value}`,
        icon: grammarIcon(grammar, token.key),
        label: (
          <>
            <span className="text-muted-foreground">{token.key}:</span>
            {item.value}
          </>
        ),
        detail: item.label,
        apply: () => replace(token, `${sign}${token.key}:${item.value}`),
      }));
    if (items.length > 0) sections.push({ title: "条件", items });
    return sections;
  }
  if (grammar.dateKeys.includes(token.key)) {
    return sections;
  }
  if (token.key !== "") return sections;

  // 演算子を入れていない語: 当てはまる演算子と、相手のアドレスを出す。
  const word = token.value.toLowerCase();
  const operators = grammar.operators.filter(
    (operator) => word === "" || operator.key.startsWith(word),
  );
  if (operators.length > 0) {
    sections.push({
      title: "検索オプション",
      items: operators.map((operator) => ({
        id: `operator-${operator.key}`,
        icon: grammarIcon(grammar, operator.key),
        label: (
          <>
            <span className="font-medium">{operator.key}:</span>{" "}
            <span className="text-muted-foreground">{operator.label}</span>
          </>
        ),
        detail: operator.example,
        apply: () => replace(token, `${sign}${operator.key}:`),
      })),
    });
  }
  if (word !== "" && contacts.length > 0) {
    const key = grammar.defaultContactKey;
    sections.push({
      title: grammar.contactTitles[canonicalKey(grammar, key)] ?? "",
      items: contacts.map((contact) => contactItem(contact, key, `${key}: `)),
    });
  }
  if (query === "" && history.length > 0) {
    sections.push({
      title: "最近の検索",
      action: (
        <Button
          variant="ghost"
          size="xs"
          onClick={clearHistory}
          className="-my-1 -mr-1.5 h-6 text-muted-foreground text-xs"
        >
          すべて消す
        </Button>
      ),
      items: history.map((item) => ({
        id: `history-${item}`,
        icon: <ClockIcon />,
        label: <HistoryLabel text={item} grammar={grammar} />,
        // チップにして出すときだけ、検索の語そのものを読み上げる。
        ariaLabel:
          splitChips(`${item} `, SEARCH_GROUPING, grammar).chips.length > 0
            ? item
            : undefined,
        apply: () => runHistory(item),
        remove: () => removeHistory(item),
      })),
    });
  }
  return sections;
}

/** 検索結果で、探す範囲 (すべてのフォルダ / 表示中のフォルダ) を切り替える。 */
export function SearchScope({
  value,
  onChange,
  folderLabel,
  className,
}: {
  value: SearchParams;
  onChange: (value: SearchParams) => void;
  folderLabel: string;
  className?: string;
}) {
  return (
    <fieldset className={cn("flex min-w-0 items-center gap-1.5", className)}>
      <legend className="sr-only">検索する範囲</legend>
      {(
        [
          ["all", "すべてのフォルダ"],
          ["folder", `${folderLabel}のみ`],
        ] as const
      ).map(([scope, label]) => (
        <Button
          key={scope}
          variant={value.scope === scope ? "secondary" : "ghost"}
          size="xs"
          aria-pressed={value.scope === scope}
          onClick={() => onChange({ ...value, scope })}
          className="min-w-0 rounded-full"
        >
          <span className="truncate">{label}</span>
        </Button>
      ))}
    </fieldset>
  );
}
