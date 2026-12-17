"use client";

import { cn } from "cn";
import {
  CaseSensitiveIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  XIcon,
} from "lucide-react";
import {
  type KeyboardEvent,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { Hint } from "@/components/hint";
import {
  SearchFieldIcon,
  searchFrameClass,
  searchInputClass,
  searchRootClass,
  searchWrapperClass,
  useSearchRoom,
} from "@/components/search-field";
import { Button } from "@/components/ui/button";
import { keepEdgeArrowKey } from "@/lib/edge-arrow-key";
import { isImeKey } from "@/lib/ime";
import {
  clearFind,
  type FindMatch,
  MAX_FIND_MATCHES,
  runFind,
  showMatch,
} from "@/lib/message-find";

/** 大文字と小文字を区別するかの切り替えのキー (VS Code などと同じ Alt+C)。 */
const CASE_SHORTCUT = "Alt+C";

/**
 * 大文字と小文字を区別するか。メールを開き直しても、アプリを開いている間は前の選択を使う。
 */
let lastCaseSensitive = false;

function useCaseSensitive() {
  const [caseSensitive, setCaseSensitive] = useState(lastCaseSensitive);
  const toggle = () =>
    setCaseSensitive((current) => {
      lastCaseSensitive = !current;
      return !current;
    });
  return [caseSensitive, toggle] as const;
}

/**
 * root の中から text を探して目立たせ、一致の数と「いま見ている一致」を返す。
 * 本文の iframe が読み込み直されたり、会話のメールを広げたりしたら、探し直す。
 */
function useMessageFind(
  rootRef: RefObject<HTMLElement | null>,
  text: string,
  caseSensitive: boolean,
) {
  const [count, setCount] = useState(0);
  const [index, setIndex] = useState(0);
  const matchesRef = useRef<FindMatch[]>([]);
  const indexRef = useRef(0);
  indexRef.current = index;

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    if (text.trim() === "") {
      // 探していないときは、表示の変化を見張らない (右上の欄は常に出しているため)。
      clearFind(root);
      matchesRef.current = [];
      setCount(0);
      setIndex(0);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = (keepIndex: boolean) => {
      const matches = runFind(root, text, { caseSensitive });
      matchesRef.current = matches;
      setCount(matches.length);
      const next = keepIndex
        ? Math.min(indexRef.current, Math.max(0, matches.length - 1))
        : 0;
      setIndex(next);
      if (matches.length > 0) showMatch(matches, next);
    };
    run(false);
    const schedule = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => run(true), 200);
    };
    // iframe の load は泡立たないが、取り込み (capture) では受け取れる。
    root.addEventListener("load", schedule, true);
    const observer = new MutationObserver((records) => {
      // 自分で付けた印 (iframe の中) はここには現れない。表示の差し替えだけを拾う。
      if (records.some((record) => record.type === "childList")) schedule();
    });
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      if (timer) clearTimeout(timer);
      root.removeEventListener("load", schedule, true);
      observer.disconnect();
      clearFind(root);
    };
  }, [rootRef, text, caseSensitive]);

  const step = (delta: 1 | -1) => {
    const matches = matchesRef.current;
    if (matches.length === 0) return;
    const next = (indexRef.current + delta + matches.length) % matches.length;
    setIndex(next);
    showMatch(matches, next);
  };

  const status =
    text.trim() === ""
      ? ""
      : count === 0
        ? "見つかりません"
        : `${index + 1} / ${count}${count >= MAX_FIND_MATCHES ? "+" : ""}`;

  return { count, status, step };
}

/** 入力欄のキー操作 (Enter / Shift+Enter で次・前、Alt+C で大文字と小文字の区別)。処理したら true。 */
function handleFindKey(
  event: KeyboardEvent<HTMLInputElement>,
  step: (delta: 1 | -1) => void,
  toggleCase: () => void,
): boolean {
  if (isImeKey(event.nativeEvent)) return false;
  if (event.key === "Enter") {
    event.preventDefault();
    step(event.shiftKey ? -1 : 1);
    return true;
  }
  // macOS の Option+C は「ç」を入力するので、押した位置 (code) で見る。
  if (
    event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    event.code === "KeyC"
  ) {
    event.preventDefault();
    toggleCase();
    return true;
  }
  return false;
}

/** 「大文字と小文字を区別する」の切り替えボタン。 */
function CaseSensitiveButton({
  pressed,
  onToggle,
  size,
  className,
}: {
  pressed: boolean;
  onToggle: () => void;
  size: "icon-xs" | "icon-sm";
  className?: string;
}) {
  return (
    <Hint label="大文字と小文字を区別する" shortcut={CASE_SHORTCUT}>
      <Button
        type="button"
        variant="ghost"
        size={size}
        aria-label="大文字と小文字を区別する"
        aria-pressed={pressed}
        // 入力欄からフォーカスを外さない (欄が縮まないように)。
        onMouseDown={(event) => event.preventDefault()}
        onClick={onToggle}
        // 書式の切り替え (editor.tsx) と同じく、押した状態は背景で示し、枠線で目立たせる。
        className={cn(
          "shrink-0 aria-pressed:bg-muted aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border aria-pressed:ring-inset",
          className,
        )}
      >
        <CaseSensitiveIcon
          className={size === "icon-xs" ? "size-3.5" : undefined}
        />
      </Button>
    </Hint>
  );
}

/**
 * 開いているメールの中を探す欄 (ツールバーの下に出す)。
 */
export function MessageFindBar({
  rootRef,
  initialText,
  request,
  onClose,
}: {
  /** 探す範囲 (メールの表示全体)。 */
  rootRef: RefObject<HTMLElement | null>;
  initialText: string;
  /** 値が変わると、欄へフォーカスを移して全体を選ぶ (もう一度開かれたとき)。 */
  request: number;
  onClose: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(initialText);
  const [shownInitial, setShownInitial] = useState(initialText);
  if (shownInitial !== initialText) {
    setShownInitial(initialText);
    setText(initialText);
  }
  const [caseSensitive, toggleCase] = useCaseSensitive();
  const { count, status, step } = useMessageFind(rootRef, text, caseSensitive);

  // biome-ignore lint/correctness/useExhaustiveDependencies: request は開き直したきっかけとして使う
  useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [request]);

  return (
    <search
      aria-label="このメールの中を検索"
      className="flex h-11 shrink-0 items-center gap-1 border-b px-2 sm:px-4"
    >
      <input
        ref={inputRef}
        type="text"
        enterKeyHint="search"
        autoComplete="off"
        spellCheck={false}
        aria-label="このメールの中を検索"
        placeholder="このメールの中を検索"
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (handleFindKey(event, step, toggleCase)) return;
          if (keepEdgeArrowKey(event)) return;
          if (event.key === "Escape") {
            event.preventDefault();
            onClose();
          }
        }}
        className="h-8 min-w-0 flex-1 rounded-md border border-input bg-transparent px-2.5 text-sm outline-none focus:border-ring focus:ring-3 focus:ring-ring/50 dark:bg-input/30"
      />
      <output
        aria-live="polite"
        className="shrink-0 px-1.5 text-muted-foreground text-xs tabular-nums"
      >
        {status}
      </output>
      <CaseSensitiveButton
        pressed={caseSensitive}
        onToggle={toggleCase}
        size="icon-sm"
      />
      <Hint label="前へ" shortcut="Shift+Enter">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="前へ"
          disabled={count === 0}
          onClick={() => step(-1)}
        >
          <ChevronUpIcon />
        </Button>
      </Hint>
      <Hint label="次へ" shortcut="Enter">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="次へ"
          disabled={count === 0}
          onClick={() => step(1)}
        >
          <ChevronDownIcon />
        </Button>
      </Hint>
      <Hint label="閉じる" shortcut="Esc">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="検索を閉じる"
          onClick={onClose}
        >
          <XIcon />
        </Button>
      </Hint>
    </search>
  );
}

/** 広げている間 (フォーカス中か、最初から広く出しているとき) だけ出す部品に付ける指定。 */
const FIELD_EXPANDED_ONLY =
  "hidden group-focus-within/search:inline-flex group-data-[room]/search:inline-flex";

/**
 * メールだけのウィンドウの右上に置く、メールの中を探す欄。見た目と広がり方はメイン画面の
 * 検索欄 (components/search-field.tsx) と同じで、探す範囲は表示しているメールだけ。
 * 語を入れるとすぐに探し、Enter / Shift+Enter で次・前へ移る。Esc で入力を消し、空なら欄を抜ける。
 */
export function MessageFindField({
  rootRef,
  initialText,
  request,
  className,
}: {
  /** 探す範囲 (メールの表示全体)。 */
  rootRef: RefObject<HTMLElement | null>;
  /** 欄に入れる語 (ショートカットキーや「メール内を検索」から)。変わると入れ替える。 */
  initialText: string;
  /** 値が変わると (0 を除く)、欄へフォーカスを移して全体を選ぶ。 */
  request: number;
  className?: string;
}) {
  const searchRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const { width, animate } = useSearchRoom(searchRef, true);
  const room = width !== null;
  const [text, setText] = useState(initialText);
  const [shownInitial, setShownInitial] = useState(initialText);
  if (shownInitial !== initialText) {
    setShownInitial(initialText);
    if (initialText) setText(initialText);
  }
  const [caseSensitive, toggleCase] = useCaseSensitive();
  const { count, status, step } = useMessageFind(rootRef, text, caseSensitive);

  useEffect(() => {
    if (request === 0) return;
    const input = inputRef.current;
    if (!input) return;
    input.focus();
    input.select();
  }, [request]);

  return (
    <search
      ref={searchRef}
      aria-label="このメールの中を検索"
      className={searchRootClass(false, className, room, animate)}
      style={width === null ? undefined : { width }}
    >
      <div
        data-room={room ? "" : undefined}
        className={searchWrapperClass(false, room)}
      >
        {/* biome-ignore lint/a11y/noStaticElementInteractions: 欄の余白を押しても入力できるようにするだけ */}
        <div
          onMouseDown={(event) => {
            if ((event.target as HTMLElement).closest("button, input")) return;
            event.preventDefault();
            inputRef.current?.focus();
          }}
          className={searchFrameClass(false)}
        >
          <SearchFieldIcon />
          <input
            ref={inputRef}
            type="text"
            enterKeyHint="search"
            autoComplete="off"
            spellCheck={false}
            aria-label="このメールの中を検索"
            placeholder="このメールの中を検索"
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={(event) => {
              if (handleFindKey(event, step, toggleCase)) return;
              if (keepEdgeArrowKey(event)) return;
              if (event.key !== "Escape") return;
              event.preventDefault();
              if (text) setText("");
              else event.currentTarget.blur();
            }}
            className={searchInputClass(false)}
          />
          {text.trim() !== "" && (
            <>
              <output
                aria-live="polite"
                className={cn(
                  FIELD_EXPANDED_ONLY,
                  "shrink-0 whitespace-nowrap px-1 text-muted-foreground text-xs tabular-nums",
                )}
              >
                {status}
              </output>
              <Hint label="前へ" shortcut="Shift+Enter">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="前へ"
                  disabled={count === 0}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => step(-1)}
                  className={cn(FIELD_EXPANDED_ONLY, "shrink-0")}
                >
                  <ChevronUpIcon />
                </Button>
              </Hint>
              <Hint label="次へ" shortcut="Enter">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="次へ"
                  disabled={count === 0}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => step(1)}
                  className={cn(FIELD_EXPANDED_ONLY, "shrink-0")}
                >
                  <ChevronDownIcon />
                </Button>
              </Hint>
            </>
          )}
          <CaseSensitiveButton
            pressed={caseSensitive}
            onToggle={toggleCase}
            size="icon-xs"
            className={FIELD_EXPANDED_ONLY}
          />
          {text && (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              aria-label="入力をクリア"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => {
                setText("");
                inputRef.current?.focus();
              }}
              className={cn(FIELD_EXPANDED_ONLY, "shrink-0")}
            >
              <XIcon />
            </Button>
          )}
        </div>
      </div>
    </search>
  );
}
