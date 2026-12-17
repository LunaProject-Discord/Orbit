"use client";

import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "cn";
import {
  ALargeSmallIcon,
  BaselineIcon,
  BoldIcon,
  ChevronDownIcon,
  EllipsisIcon,
  ItalicIcon,
  LinkIcon,
  ListIcon,
  ListIndentDecreaseIcon,
  ListIndentIncreaseIcon,
  ListOrderedIcon,
  RemoveFormattingIcon,
  StrikethroughIcon,
  TextAlignCenterIcon,
  TextAlignEndIcon,
  TextAlignStartIcon,
  TextQuoteIcon,
  TypeIcon,
  UnderlineIcon,
} from "lucide-react";
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { EmojiPickerButton } from "@/components/emoji-picker";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { sanitizeHtml } from "@/lib/compose";
import { popupCollisionPadding } from "@/lib/desktop/title-bar-height";
import {
  insertTextWithLinks,
  linkWordBeforeCaret,
} from "@/lib/editor-autolink";
import {
  consumeLineMarker,
  editorRange,
  exitQuoteFromEmptyLine,
  indentLines,
  inListItem,
  paragraphEnterKind,
  quoteAt,
  stripSentinel,
  toggleQuote,
} from "@/lib/editor-format";
import { insertIntoField } from "@/lib/emoji/insert";
import { isImeKey } from "@/lib/ime";
import { linkHrefFromInput } from "@/lib/link-href";
import { isNativeApp } from "@/lib/native/app";
import {
  keyClearsSuppression,
  type SelectionInput,
  shouldShowSelectionBar,
} from "@/lib/selection-format-bar";

/** 書式のボタンで実行する操作。 */
export type FormatCommand =
  | "bold"
  | "italic"
  | "underline"
  | "strikeThrough"
  | "insertOrderedList"
  | "insertUnorderedList"
  | "quote"
  | "indent"
  | "outdent"
  | "justifyLeft"
  | "justifyCenter"
  | "justifyRight"
  | "removeFormat";

function isMac(): boolean {
  return (
    typeof navigator !== "undefined" &&
    /Mac|iPhone|iPad|iPod/.test(navigator.platform)
  );
}

/** ショートカットの表記 (Mac では ⌘ と ⇧ と ⌥)。 */
function keys(...parts: ("mod" | "shift" | "alt" | string)[]): string {
  const mac = isMac();
  return parts
    .map((part) =>
      part === "mod"
        ? mac
          ? "⌘"
          : "Ctrl"
        : part === "shift"
          ? mac
            ? "⇧"
            : "Shift"
          : part === "alt"
            ? mac
              ? "⌥"
              : "Alt"
            : part,
    )
    .join(mac ? "" : "+");
}

type ButtonFormat = {
  command: FormatCommand;
  label: string;
  icon: ReactNode;
  shortcut?: () => string;
};

const inlineFormats: ButtonFormat[] = [
  {
    command: "bold",
    label: "太字",
    icon: <BoldIcon />,
    shortcut: () => keys("mod", "B"),
  },
  {
    command: "italic",
    label: "斜体",
    icon: <ItalicIcon />,
    shortcut: () => keys("mod", "I"),
  },
  {
    command: "underline",
    label: "下線",
    icon: <UnderlineIcon />,
    shortcut: () => keys("mod", "U"),
  },
  {
    command: "strikeThrough",
    label: "取り消し線",
    icon: <StrikethroughIcon />,
    shortcut: () => keys("alt", "shift", "5"),
  },
];

const blockFormats: ButtonFormat[] = [
  {
    command: "insertOrderedList",
    label: "番号付きリスト",
    icon: <ListOrderedIcon />,
    shortcut: () => keys("mod", "shift", "7"),
  },
  {
    command: "insertUnorderedList",
    label: "箇条書き",
    icon: <ListIcon />,
    shortcut: () => keys("mod", "shift", "8"),
  },
  {
    command: "outdent",
    label: "インデントを減らす",
    icon: <ListIndentDecreaseIcon />,
    shortcut: () => keys("mod", "["),
  },
  {
    command: "indent",
    label: "インデントを増やす",
    icon: <ListIndentIncreaseIcon />,
    shortcut: () => keys("mod", "]"),
  },
  {
    command: "quote",
    label: "引用",
    icon: <TextQuoteIcon />,
    shortcut: () => keys("mod", "shift", "9"),
  },
];

const clearFormat: ButtonFormat = {
  command: "removeFormat",
  label: "書式をクリア",
  icon: <RemoveFormattingIcon />,
  shortcut: () => keys("mod", "\\"),
};

/** 選んだ文字の近くのバーに並べる、段落の書式 (インデントは書式バーだけ)。 */
const miniBlockFormats = blockFormats.filter(
  (format) => format.command !== "indent" && format.command !== "outdent",
);

const aligns: { command: FormatCommand; label: string; icon: ReactNode }[] = [
  { command: "justifyLeft", label: "左揃え", icon: <TextAlignStartIcon /> },
  {
    command: "justifyCenter",
    label: "中央揃え",
    icon: <TextAlignCenterIcon />,
  },
  { command: "justifyRight", label: "右揃え", icon: <TextAlignEndIcon /> },
];

/** 文字の大きさ。value は execCommand("fontSize") の 1〜7。 */
const sizes = [
  { value: "1", label: "小", className: "text-xs" },
  { value: null, label: "標準", className: "text-sm" },
  { value: "4", label: "大", className: "text-base" },
  { value: "6", label: "特大", className: "text-xl" },
] as const;

/**
 * 文字の色とマーカーの色。暗い画面でも明るい画面でも読める中間の濃さにする。
 * 相手のメールソフトでもそのまま表示される。
 */
export const TEXT_COLORS = [
  { value: "#dc2626", label: "赤" },
  { value: "#ea580c", label: "オレンジ" },
  { value: "#ca8a04", label: "黄" },
  { value: "#16a34a", label: "緑" },
  { value: "#0891b2", label: "水色" },
  { value: "#2563eb", label: "青" },
  { value: "#7c3aed", label: "紫" },
  { value: "#db2777", label: "ピンク" },
  { value: "#6b7280", label: "グレー" },
] as const;

export const HIGHLIGHT_COLORS = [
  { value: "#fef08a", label: "黄" },
  { value: "#bbf7d0", label: "緑" },
  { value: "#bae6fd", label: "水色" },
  { value: "#fbcfe8", label: "ピンク" },
  { value: "#fed7aa", label: "オレンジ" },
  { value: "#e5e7eb", label: "グレー" },
] as const;

/** 「標準に戻す」ときにいったん付ける、目印の値。 */
const SENTINEL_TEXT = "#010203";
const SENTINEL_HIGHLIGHT = "#010204";
const SENTINEL_SIZE = "7";
const SENTINEL_SIZE_CSS = "xxx-large";

const FORMAT_BAR_KEY = "mail.compose-format-bar.v1";

function loadFormatBar(): boolean {
  try {
    return window.localStorage.getItem(FORMAT_BAR_KEY) !== "off";
  } catch {
    return true;
  }
}

function storeFormatBar(open: boolean): void {
  try {
    if (open) window.localStorage.removeItem(FORMAT_BAR_KEY);
    else window.localStorage.setItem(FORMAT_BAR_KEY, "off");
  } catch {
    // 保存できない環境では、次に開いたときに表示に戻るだけ。
  }
}

/** 状態 (押されているか) を調べる操作。 */
const STATEFUL: FormatCommand[] = [
  "bold",
  "italic",
  "underline",
  "strikeThrough",
  "insertOrderedList",
  "insertUnorderedList",
  "justifyCenter",
  "justifyRight",
];

/**
 * 本文の入力欄 (書式付き) と、書式のボタン。
 * 内容はブラウザーの編集機能 (contentEditable) に任せ、変わるたびに HTML を親へ伝える。
 * children は入力欄とツールバーの間に置くもの (添付ファイルの一覧など)。
 * 書式のボタンは、入力欄とツールバーの間の 1 行 (書式バー) に並べ、ツールバーの「書式」で出し入れする。
 */
/** ツールバーを target の中に出す (無ければその場に)。React のイベントは作成画面の form へ伝わる。 */
function pinToolbar(target: HTMLElement | null, node: ReactNode) {
  return target ? createPortal(node, target) : node;
}

export function Editor({
  editorRef,
  initialHtml,
  disabled,
  label = "本文",
  onChange,
  onFiles,
  toolbar,
  children,
  flow = false,
  collapseQuote = false,
  toolbarTarget = null,
}: {
  editorRef: React.RefObject<HTMLDivElement | null>;
  initialHtml: string;
  disabled: boolean;
  /** 入力欄の名前 (読み上げ用)。 */
  label?: string;
  onChange: (html: string) => void;
  /** 貼り付けられたファイルの受け取り先。無ければファイルの貼り付けは無視する。 */
  onFiles?: (files: File[]) => void;
  /** format は「書式」の切り替え、リンク、絵文字のボタン。 */
  toolbar: (format: ReactNode) => ReactNode;
  children?: ReactNode;
  /** 入力欄の中ではスクロールせず、内容に合わせて伸ばす (外側の枠ごとスクロールする)。 */
  flow?: boolean;
  /**
   * 返信・転送の引用 (data-quote) を隠し、「…」のボタンで出せるようにする (Outlook と同じ)。
   * 隠しても引用は本文に残り、送信される。
   */
  collapseQuote?: boolean;
  /**
   * 書式バー・リンクの入力・ツールバーを出す場所。メールを表示する部分の下端に留めた枠
   * (mail-app の renderDockedCompose) を渡すと、会話を読み進めても下に出し続ける。
   */
  toolbarTarget?: HTMLElement | null;
}) {
  /** 隠している引用を出したか。引用が無い本文では使わない。 */
  const [quoteShown, setQuoteShown] = useState(false);
  const hasQuote = collapseQuote && initialHtml.includes("data-quote");
  const [active, setActive] = useState<Partial<Record<string, boolean>>>({});
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const [formatBar, setFormatBar] = useState(loadFormatBar);
  /** 文字の色の選択を開いている場所 (書式バーか、選んだ文字の近くのバーか)。 */
  const [colorOpen, setColorOpen] = useState<"bar" | "mini" | null>(null);
  /** リンクや絵文字、色を入れる範囲。ほかの入力欄やメニューへ移る前の選択を覚えておく。 */
  const savedRange = useRef<Range | null>(null);
  const linkRef = useRef<HTMLInputElement>(null);

  // 最初の内容を入れる。保存してあった下書きも通るので、許可したタグだけに整えてから入れる。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 入れるのは最初の 1 回だけ (以後は入力欄が内容を持つ)
  useLayoutEffect(() => {
    if (editorRef.current) {
      editorRef.current.innerHTML = sanitizeHtml(initialHtml, { rich: true });
    }
  }, []);

  const refreshActive = useCallback(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const range = editorRange(editor);
    if (!range) return;
    const next: Record<string, boolean> = {};
    for (const command of STATEFUL) {
      try {
        next[command] = document.queryCommandState(command);
      } catch {
        next[command] = false;
      }
    }
    next.quote = quoteAt(editor, range) !== null;
    setActive(next);
  }, [editorRef]);

  useEffect(() => {
    document.addEventListener("selectionchange", refreshActive);
    return () => document.removeEventListener("selectionchange", refreshActive);
  }, [refreshActive]);

  // 選んだ文字の近くに出す書式のバー (Word のミニツールバーに近いもの)。判定は lib/selection-format-bar.ts。
  const [miniOpen, setMiniOpen] = useState(false);
  const mini = useRef({
    open: false,
    pointerDown: false,
    input: null as SelectionInput | null,
    suppressed: false,
    childOpen: false,
  });
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;

  const updateMini = useCallback(() => {
    const editor = editorRef.current;
    const state = mini.current;
    const range = editor ? editorRange(editor) : null;
    const next = shouldShowSelectionBar({
      // スマホアプリでは OS の選択メニューに任せる。
      enabled: !!editor && !disabledRef.current && !isNativeApp(),
      focused: !!editor && editor.contains(document.activeElement),
      selected: !!range && !range.collapsed,
      pointerDown: state.pointerDown,
      input: state.input,
      suppressed: state.suppressed,
      childOpen: state.childOpen,
      open: state.open,
    });
    if (next === state.open) return;
    state.open = next;
    setMiniOpen(next);
  }, [editorRef]);

  /** バーを閉じ、次に文字を選び直すまで出さない (右クリック・Esc)。 */
  const suppressMini = useCallback(() => {
    mini.current.suppressed = true;
    updateMini();
  }, [updateMini]);

  useEffect(() => {
    const editor = editorRef.current;
    if (!editor) return;
    const onSelection = () => updateMini();
    const onPointerDown = (event: PointerEvent) => {
      const state = mini.current;
      state.input =
        event.pointerType === "touch" || event.pointerType === "pen"
          ? event.pointerType
          : "mouse";
      if (event.button !== 0) {
        // 右クリックのメニュー (デスクトップ版の独自メニューやブラウザーのメニュー) と重ねない。
        state.suppressed = true;
      } else {
        state.suppressed = false;
        state.pointerDown = true;
      }
      updateMini();
    };
    const onPointerUp = () => {
      if (!mini.current.pointerDown) return;
      mini.current.pointerDown = false;
      updateMini();
    };
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (!keyClearsSuppression(event.key)) return;
      mini.current.input = "keyboard";
      mini.current.suppressed = false;
    };
    const onContextMenu = () => suppressMini();
    document.addEventListener("selectionchange", onSelection);
    // ボタンを離すのは入力欄の外のこともある。
    document.addEventListener("pointerup", onPointerUp);
    document.addEventListener("pointercancel", onPointerUp);
    editor.addEventListener("pointerdown", onPointerDown);
    editor.addEventListener("keydown", onKeyDown, true);
    editor.addEventListener("keyup", onSelection);
    editor.addEventListener("focusout", onSelection);
    // メニューを閉じてフォーカスが戻ったとき (選択は変わらないので selectionchange は来ない)。
    editor.addEventListener("focusin", onSelection);
    editor.addEventListener("contextmenu", onContextMenu, true);
    return () => {
      document.removeEventListener("selectionchange", onSelection);
      document.removeEventListener("pointerup", onPointerUp);
      document.removeEventListener("pointercancel", onPointerUp);
      editor.removeEventListener("pointerdown", onPointerDown);
      editor.removeEventListener("keydown", onKeyDown, true);
      editor.removeEventListener("keyup", onSelection);
      editor.removeEventListener("focusout", onSelection);
      editor.removeEventListener("focusin", onSelection);
      editor.removeEventListener("contextmenu", onContextMenu, true);
    };
  }, [editorRef, updateMini, suppressMini]);

  // 使えなくなったら (送信中など) 閉じる。
  useEffect(() => {
    void disabled;
    updateMini();
  }, [disabled, updateMini]);

  /** バーの中のメニュー (文字の大きさ・色) の開閉。開いている間はバーを閉じない。 */
  const setMiniChild = useCallback(
    (open: boolean) => {
      mini.current.childOpen = open;
      if (!open) requestAnimationFrame(updateMini);
    },
    [updateMini],
  );

  /** バーを置く位置の基準 (選んでいる範囲)。スクロールに合わせて位置を直す。 */
  const miniAnchor = useMemo(() => {
    let last = new DOMRect();
    return {
      getBoundingClientRect: () => {
        const editor = editorRef.current;
        const range = editor ? editorRange(editor) : null;
        if (range && !range.collapsed) last = range.getBoundingClientRect();
        return last;
      },
      get contextElement() {
        return editorRef.current ?? undefined;
      },
    };
  }, [editorRef]);

  const emit = () => onChange(editorRef.current?.innerHTML ?? "");

  /** 本文の中の選択範囲を覚える (ほかの入力欄やメニューへフォーカスが移る前に呼ぶ)。 */
  function saveRange() {
    const editor = editorRef.current;
    savedRange.current = editor
      ? (editorRange(editor)?.cloneRange() ?? null)
      : null;
  }

  /** 入力欄にフォーカスを戻し、覚えておいた選択範囲 (無ければ今の選択) を選び直す。 */
  function focusEditor() {
    const editor = editorRef.current;
    if (!editor) return null;
    const hadFocus = editor.contains(document.activeElement);
    editor.focus();
    const range = savedRange.current;
    if (!hadFocus && range && editor.contains(range.commonAncestorContainer)) {
      const selection = window.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    }
    savedRange.current = null;
    return editor;
  }

  /** 色や大きさは、タグ (font) ではなく style で付ける。 */
  function withCss(action: () => void) {
    try {
      document.execCommand("styleWithCSS", false, "true");
      action();
    } finally {
      document.execCommand("styleWithCSS", false, "false");
    }
  }

  function run(command: FormatCommand) {
    const editor = focusEditor();
    if (!editor) return;
    switch (command) {
      case "quote":
        toggleQuote(editor);
        break;
      case "indent":
      case "outdent":
        // 箇条書きの中は、リストの入れ子にする。
        if (inListItem(editor, editorRange(editor))) {
          document.execCommand(command);
        } else {
          indentLines(editor, command === "indent" ? 1 : -1);
        }
        break;
      case "justifyLeft":
      case "justifyCenter":
      case "justifyRight":
        withCss(() => document.execCommand(command));
        break;
      default:
        document.execCommand(command);
    }
    emit();
    refreshActive();
  }

  function applySize(value: string | null) {
    const editor = focusEditor();
    if (!editor) return;
    withCss(() =>
      document.execCommand("fontSize", false, value ?? SENTINEL_SIZE),
    );
    if (value === null) {
      stripSentinel(editor, "font-size", SENTINEL_SIZE_CSS, {
        name: "size",
        value: SENTINEL_SIZE,
      });
    }
    emit();
  }

  function applyColor(kind: "text" | "highlight", value: string | null) {
    setColorOpen(null);
    const editor = focusEditor();
    if (!editor) return;
    const sentinel = kind === "text" ? SENTINEL_TEXT : SENTINEL_HIGHLIGHT;
    withCss(() =>
      document.execCommand(
        kind === "text" ? "foreColor" : "hiliteColor",
        false,
        value ?? sentinel,
      ),
    );
    if (value === null) {
      stripSentinel(
        editor,
        kind === "text" ? "color" : "background-color",
        sentinel,
        kind === "text" ? { name: "color", value: sentinel } : undefined,
      );
    }
    emit();
  }

  // リンク先を入力している間も、リンクを付ける範囲が分かるよう、選んでいた範囲に色を残す
  // (入力欄へフォーカスが移ると、本文の選択の色は消えてしまう)。本文を押したら消す。
  useEffect(() => {
    const editor = editorRef.current;
    const range = savedRange.current;
    if (!linkOpen || !editor || !range || range.collapsed) return;
    const clear = keepSelectionMark(range);
    editor.addEventListener("focusin", clear);
    return () => {
      editor.removeEventListener("focusin", clear);
      clear();
    };
  }, [linkOpen, editorRef]);

  function openLink() {
    saveRange();
    setLinkUrl("");
    setLinkOpen(true);
    requestAnimationFrame(() => linkRef.current?.focus());
  }

  function applyLink() {
    const raw = linkUrl.trim();
    setLinkOpen(false);
    const editor = editorRef.current;
    if (!raw || !editor) return;
    const url = linkHrefFromInput(raw);
    editor.focus();
    const selection = window.getSelection();
    if (savedRange.current && selection) {
      selection.removeAllRanges();
      selection.addRange(savedRange.current);
    }
    if (selection?.isCollapsed ?? true) {
      // 何も選んでいなければ、URL そのものをリンクとして入れる。
      const link = document.createElement("a");
      link.href = url;
      link.textContent = raw;
      document.execCommand("insertHTML", false, link.outerHTML);
    } else {
      document.execCommand("createLink", false, url);
    }
    emit();
  }

  /** 覚えておいた位置 (無ければ本文の末尾) に、文字を入れる。 */
  function insertText(text: string) {
    const editor = editorRef.current;
    if (!editor) return;
    editor.focus();
    const selection = window.getSelection();
    if (selection) {
      let range = savedRange.current;
      if (!range) {
        range = document.createRange();
        range.selectNodeContents(editor);
        range.collapse(false);
      }
      selection.removeAllRanges();
      selection.addRange(range);
    }
    document.execCommand("insertText", false, text);
    emit();
  }

  function handlePaste(event: ClipboardEvent<HTMLDivElement>) {
    const files = [...event.clipboardData.files];
    if (files.length > 0) {
      event.preventDefault();
      onFiles?.(files);
      return;
    }
    // ほかの画面の書式を持ち込まないよう、文字だけを貼り付ける。
    event.preventDefault();
    const text = event.clipboardData.getData("text/plain");
    const editor = editorRef.current;
    // 貼り付けた URL とメールアドレスは、Outlook と同じくリンクにする。
    if (editor) insertTextWithLinks(editor, text);
    else document.execCommand("insertText", false, text);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (isImeKey(event.nativeEvent) || disabled) return;
    const mod = isMac() ? event.metaKey : event.ctrlKey;
    // Enter / Shift+Enter で行を終えたら、直前の URL やメールアドレスをリンクにする (Outlook と同じ)。
    if (
      event.key === "Enter" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      editorRef.current
    ) {
      linkWordBeforeCaret(editorRef.current);
    }
    // 引用の最後の空行で Enter を押したら、引用を抜ける。
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !mod &&
      !event.altKey &&
      editorRef.current &&
      exitQuoteFromEmptyLine(editorRef.current)
    ) {
      event.preventDefault();
      emit();
      refreshActive();
      return;
    }
    // Outlook と同じく、Enter は段落を分け (段落のあいだが少し空く)、Shift+Enter は段落の中で改行する
    // (Shift+Enter はブラウザーの標準の動きで <br> が入る)。
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      editorRef.current
    ) {
      const kind = paragraphEnterKind(editorRef.current);
      if (kind) {
        event.preventDefault();
        if (kind === "convert") {
          document.execCommand("formatBlock", false, "p");
        }
        document.execCommand("insertParagraph");
        emit();
        refreshActive();
        return;
      }
    }
    let command: FormatCommand | null = null;
    if (mod && event.shiftKey && !event.altKey) {
      // Shift を押すと記号になる配列があるので、キーの位置 (code) で見る。
      if (event.code === "Digit7") command = "insertOrderedList";
      else if (event.code === "Digit8") command = "insertUnorderedList";
      else if (event.code === "Digit9") command = "quote";
    } else if (event.altKey && event.shiftKey && !mod) {
      if (event.code === "Digit5") command = "strikeThrough";
    } else if (mod && !event.shiftKey && !event.altKey) {
      if (event.key === "]") command = "indent";
      else if (event.key === "[") command = "outdent";
      else if (event.key === "\\" || event.key === "¥")
        command = "removeFormat";
      else if (event.key.toLowerCase() === "k") {
        event.preventDefault();
        openLink();
        return;
      }
    }
    if (!command) return;
    event.preventDefault();
    run(command);
  }

  function handleInput(event: FormEvent<HTMLDivElement>) {
    const native = event.nativeEvent as InputEvent;
    const editor = editorRef.current;
    // 行頭に「> 」「1. 」「- 」と打つと、引用・番号付きリスト・箇条書きにする。
    if (
      editor &&
      native.inputType === "insertText" &&
      (native.data === " " || native.data === "　")
    ) {
      const marker = consumeLineMarker(editor);
      if (marker === "orderedList") document.execCommand("insertOrderedList");
      else if (marker === "unorderedList") {
        document.execCommand("insertUnorderedList");
      }
      if (marker) refreshActive();
      // 空白を打ったら、その前の URL やメールアドレスをリンクにする (Outlook と同じ)。
      else linkWordBeforeCaret(editor, 1);
    }
    emit();
  }

  function toggleFormatBar() {
    setFormatBar((current) => {
      storeFormatBar(!current);
      return !current;
    });
  }

  const formatButton = (format: ButtonFormat) => (
    <Hint
      key={format.command}
      label={format.label}
      shortcut={format.shortcut?.()}
      side="top"
    >
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label={format.label}
        aria-pressed={active[format.command] ?? false}
        disabled={disabled}
        // 押しても本文の選択が外れないようにする。
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => run(format.command)}
        className="aria-pressed:bg-muted"
      >
        {format.icon}
      </Button>
    </Hint>
  );

  /** 文字の大きさのメニュー。onOpenChange は選んだ文字の近くのバーで使う。 */
  const sizeMenu = (onOpenChange?: (open: boolean) => void) => (
    <DropdownMenu onOpenChange={onOpenChange}>
      <Hint label="文字の大きさ" side="top">
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="文字の大きさ"
              disabled={disabled}
              onMouseDown={(event) => {
                event.preventDefault();
                saveRange();
              }}
              className="shrink-0 gap-0.5 px-1.5"
            />
          }
        >
          <ALargeSmallIcon />
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent
        align="start"
        side="top"
        // 選んだあとは本文へフォーカスを戻す (メニューが閉じるとフォーカスが外れ、選択中のバーも閉じてしまう)。
        finalFocus={editorRef}
        className="w-auto min-w-28"
      >
        {sizes.map((size) => (
          <DropdownMenuItem
            key={size.label}
            onClick={() => applySize(size.value)}
            className={size.className}
          >
            {size.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );

  /** 文字の色とマーカーの選択。 */
  const colorMenu = (place: "bar" | "mini") => (
    <Popover
      open={colorOpen === place}
      onOpenChange={(open) => {
        setColorOpen(open ? place : null);
        if (place === "mini") setMiniChild(open);
      }}
    >
      <Hint label="文字の色とマーカー" side="top">
        <PopoverTrigger
          render={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label="文字の色とマーカー"
              disabled={disabled}
              onMouseDown={(event) => {
                event.preventDefault();
                saveRange();
              }}
              className="shrink-0 gap-0.5 px-1.5"
            />
          }
        >
          <BaselineIcon />
          <ChevronDownIcon className="size-3 text-muted-foreground" />
        </PopoverTrigger>
      </Hint>
      <PopoverContent
        align="start"
        side="top"
        finalFocus={false}
        initialFocus={false}
        className="w-auto gap-3"
      >
        <PopoverTitle className="sr-only">文字の色とマーカー</PopoverTitle>
        <ColorChoices
          title="文字の色"
          colors={TEXT_COLORS}
          kind="text"
          onSelect={(value) => applyColor("text", value)}
        />
        <ColorChoices
          title="マーカー"
          colors={HIGHLIGHT_COLORS}
          kind="highlight"
          onSelect={(value) => applyColor("highlight", value)}
        />
      </PopoverContent>
    </Popover>
  );

  const separator = (
    <span className="mx-0.5 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
  );
  const alignIcon = active.justifyCenter
    ? aligns[1]?.icon
    : active.justifyRight
      ? aligns[2]?.icon
      : aligns[0]?.icon;

  return (
    <>
      {/* biome-ignore lint/a11y/useSemanticElements: 書式付きの入力欄は textarea では作れない */}
      <div
        ref={editorRef}
        role="textbox"
        aria-multiline="true"
        aria-label={label}
        tabIndex={0}
        contentEditable={!disabled}
        suppressContentEditableWarning
        onInput={handleInput}
        onKeyDown={handleKeyDown}
        onPaste={handlePaste}
        // 元のメールの見た目のまま引用した部分 (data-original) は、作成画面の表の余白や
        // ダークテーマの文字色を当てず、白地に元の色で見せる (lib/original-style.ts)。
        // 本文の中のリンクを押しても、ページを移動しない。
        onClick={(event) => {
          if ((event.target as HTMLElement).closest("a"))
            event.preventDefault();
        }}
        className={cn(
          "min-h-40 max-sm:min-h-0 break-words px-4 py-3 text-base leading-relaxed outline-none md:text-sm [&_a]:text-primary [&_a]:underline [&_blockquote]:my-2 [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_h1]:font-semibold [&_h1]:text-lg [&_h2]:font-semibold [&_h2]:text-base [&_h3]:font-semibold [&_hr]:my-2 [&_ol]:list-decimal [&_p:not([data-original]_p)]:mb-[1em] [&_ol]:pl-6 [&_pre]:whitespace-pre-wrap [&_td:not([data-original]_td)]:pr-3 [&_td:not([data-original]_td)]:align-top [&_th:not([data-original]_th)]:pr-3 [&_th:not([data-original]_th)]:text-left [&_[data-original]]:max-w-full [&_[data-original]]:overflow-x-auto [&_[data-original]]:text-neutral-900 dark:[&_[data-original]]:rounded-md dark:[&_[data-original]]:bg-white dark:[&_[data-original]]:p-2 [&_[data-original]_img]:inline [&_img[data-orbit-src]]:bg-neutral-200 [&_ul]:list-disc [&_ul]:pl-6 dark:[&_[style*=background-color]]:text-neutral-900",
          flow ? "flex-none" : "flex-1 overflow-y-auto",
          hasQuote && !quoteShown && "[&_[data-quote]]:hidden",
        )}
      />
      {hasQuote && (
        <div className="shrink-0 px-4 pb-2">
          <Hint label={quoteShown ? "引用を隠す" : "引用を表示"}>
            <Button
              type="button"
              variant="secondary"
              size="xs"
              aria-label={quoteShown ? "引用を隠す" : "引用を表示"}
              aria-expanded={quoteShown}
              onClick={() => setQuoteShown((shown) => !shown)}
            >
              <EllipsisIcon />
            </Button>
          </Hint>
        </div>
      )}
      <PopoverPrimitive.Root
        open={miniOpen}
        modal={false}
        onOpenChange={(open, details) => {
          if (open) return;
          // Esc で閉じたら、選び直すまで出さない。入力欄の中を押したときは、離したときに改めて判定する。
          if (details.reason === "escape-key") suppressMini();
          else if (!mini.current.childOpen) {
            mini.current.open = false;
            setMiniOpen(false);
          }
        }}
      >
        <PopoverPrimitive.Portal>
          <PopoverPrimitive.Positioner
            anchor={miniAnchor}
            side="top"
            align="center"
            sideOffset={8}
            collisionPadding={popupCollisionPadding()}
            positionMethod="fixed"
            // デスクトップ版のタイトルバー (z-[60]) より手前に出す。選んだ範囲がスクロールで隠れたら隠す。
            className="isolate z-[70] data-anchor-hidden:invisible"
          >
            <PopoverPrimitive.Popup
              role="toolbar"
              aria-label="選んだ文字の書式"
              // 本文の入力を続けられるよう、フォーカスは入力欄に残す。
              initialFocus={false}
              finalFocus={false}
              className="flex origin-(--transform-origin) items-center gap-0.5 rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10 outline-hidden duration-100 data-[side=bottom]:slide-in-from-top-2 data-[side=top]:slide-in-from-bottom-2 data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95"
            >
              {sizeMenu(setMiniChild)}
              {separator}
              {inlineFormats.map(formatButton)}
              {colorMenu("mini")}
              {separator}
              <Hint label="リンク" shortcut={keys("mod", "K")} side="top">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  aria-label="リンク"
                  disabled={disabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={openLink}
                >
                  <LinkIcon />
                </Button>
              </Hint>
              {miniBlockFormats.map(formatButton)}
              {separator}
              {formatButton(clearFormat)}
            </PopoverPrimitive.Popup>
          </PopoverPrimitive.Positioner>
        </PopoverPrimitive.Portal>
      </PopoverPrimitive.Root>
      {children}
      {/* toolbarTarget があれば、書式と送信のツールバーをそこ (メールを表示する部分の下端) に出す。 */}
      {pinToolbar(
        toolbarTarget,
        <div className={flow ? "flex flex-col bg-background" : "contents"}>
          {linkOpen && (
            <div className="flex shrink-0 items-center gap-2 border-t px-3 py-2">
              <Input
                ref={linkRef}
                type="url"
                aria-label="リンク先の URL"
                placeholder="https://example.com"
                value={linkUrl}
                onChange={(event) => setLinkUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (isImeKey(event.nativeEvent)) return;
                  if (event.key === "Enter") {
                    event.preventDefault();
                    event.stopPropagation();
                    applyLink();
                  } else if (event.key === "Escape") {
                    event.preventDefault();
                    event.stopPropagation();
                    setLinkOpen(false);
                    // 選んでいた範囲を選び直して本文へ戻る。
                    focusEditor();
                  }
                }}
                className="h-8"
              />
              <Button type="button" size="sm" onClick={applyLink}>
                リンクを付ける
              </Button>
            </div>
          )}
          {formatBar && (
            <div
              role="toolbar"
              aria-label="書式"
              className="flex [scrollbar-width:none] shrink-0 items-center gap-0.5 overflow-x-auto border-t px-2 py-1"
            >
              {sizeMenu()}
              {separator}
              {inlineFormats.map(formatButton)}
              {colorMenu("bar")}
              {separator}
              <DropdownMenu>
                <Hint label="配置" side="top">
                  <DropdownMenuTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        aria-label="配置"
                        disabled={disabled}
                        onMouseDown={(event) => {
                          event.preventDefault();
                          saveRange();
                        }}
                        className="shrink-0 gap-0.5 px-1.5"
                      />
                    }
                  >
                    {alignIcon}
                    <ChevronDownIcon className="size-3 text-muted-foreground" />
                  </DropdownMenuTrigger>
                </Hint>
                <DropdownMenuContent
                  align="start"
                  side="top"
                  finalFocus={editorRef}
                  className="w-auto min-w-32"
                >
                  {aligns.map((align) => (
                    <DropdownMenuItem
                      key={align.command}
                      onClick={() => run(align.command)}
                    >
                      {align.icon}
                      {align.label}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
              {blockFormats.map(formatButton)}
              {separator}
              {formatButton(clearFormat)}
            </div>
          )}
          {toolbar(
            <>
              <Hint label={formatBar ? "書式を隠す" : "書式"} side="top">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="書式"
                  aria-pressed={formatBar}
                  disabled={disabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={toggleFormatBar}
                  className="aria-pressed:bg-muted"
                >
                  <TypeIcon />
                </Button>
              </Hint>
              <Hint label="リンク" shortcut={keys("mod", "K")} side="top">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="リンク"
                  aria-expanded={linkOpen}
                  disabled={disabled}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => (linkOpen ? setLinkOpen(false) : openLink())}
                >
                  <LinkIcon />
                </Button>
              </Hint>
              <EmojiPickerButton
                disabled={disabled}
                onOpen={saveRange}
                onSelect={insertText}
              />
            </>,
          )}
        </div>,
      )}
    </>
  );
}

/** 選んでいた範囲に付ける色の名前 (globals.css の ::highlight)。 */
const KEPT_SELECTION = "orbit-kept-selection";

/**
 * 範囲に、選択と同じ色を付ける (CSS Custom Highlight API)。本文の中身は変えない。
 * 使えないブラウザーでは何もしない。戻り値で色を消す。
 */
function keepSelectionMark(range: Range): () => void {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return () => {};
  const highlight = new Highlight(range.cloneRange());
  CSS.highlights.set(KEPT_SELECTION, highlight);
  return () => {
    if (CSS.highlights.get(KEPT_SELECTION) === highlight) {
      CSS.highlights.delete(KEPT_SELECTION);
    }
  };
}

function ColorChoices({
  title,
  colors,
  kind,
  onSelect,
}: {
  title: string;
  colors: readonly { value: string; label: string }[];
  kind: "text" | "highlight";
  onSelect: (value: string | null) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-muted-foreground text-xs">{title}</legend>
      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => onSelect(null)}
          className="flex h-7 items-center rounded-md border px-2 text-xs outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring/50"
        >
          {kind === "text" ? "標準" : "なし"}
        </button>
        {colors.map((color) => (
          <button
            key={color.value}
            type="button"
            aria-label={`${title}: ${color.label}`}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(color.value)}
            className={cn(
              "flex size-7 items-center justify-center rounded-md border font-semibold text-sm outline-none hover:ring-2 hover:ring-ring/30 focus-visible:ring-2 focus-visible:ring-ring/50",
              kind === "highlight" && "text-neutral-900",
            )}
            style={
              kind === "text"
                ? { color: color.value }
                : { backgroundColor: color.value }
            }
          >
            A
          </button>
        ))}
      </div>
    </fieldset>
  );
}

/**
 * テキストだけで書くときの本文の入力欄。書式のボタンは無く、ツールバーには絵文字だけを渡す。
 * children は入力欄とツールバーの間に置くもの (添付ファイルの一覧など)。
 */
export function TextEditor({
  textRef,
  value,
  disabled,
  label = "本文",
  onChange,
  onFiles,
  toolbar,
  children,
  flow = false,
  toolbarTarget = null,
}: {
  textRef: React.RefObject<HTMLTextAreaElement | null>;
  value: string;
  disabled: boolean;
  label?: string;
  onChange: (text: string) => void;
  onFiles?: (files: File[]) => void;
  /** format は絵文字のボタン。 */
  toolbar: (format: ReactNode) => ReactNode;
  children?: ReactNode;
  /** 入力欄の中ではスクロールせず、内容に合わせて伸ばす (Editor の flow と同じ)。 */
  flow?: boolean;
  /** ツールバーを出す場所 (Editor の toolbarTarget と同じ)。 */
  toolbarTarget?: HTMLElement | null;
}) {
  return (
    <>
      <textarea
        ref={textRef}
        aria-label={label}
        value={value}
        readOnly={disabled}
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const files = [...event.clipboardData.files];
          if (files.length === 0) return;
          event.preventDefault();
          onFiles?.(files);
        }}
        className={cn(
          "min-h-40 max-sm:min-h-0 resize-none bg-transparent px-4 py-3 text-base leading-relaxed outline-none md:text-sm",
          flow ? "field-sizing-content flex-none" : "flex-1",
        )}
      />
      {children}
      {pinToolbar(
        toolbarTarget,
        <div className={flow ? "flex flex-col bg-background" : "contents"}>
          {toolbar(
            <EmojiPickerButton
              disabled={disabled}
              onSelect={(emoji) =>
                insertIntoField(textRef.current, value, emoji, onChange)
              }
            />,
          )}
        </div>,
      )}
    </>
  );
}
