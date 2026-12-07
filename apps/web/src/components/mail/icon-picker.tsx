"use client";

import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import {
  type CSSProperties,
  type ReactNode,
  type RefObject,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  EmojiPickerPanel,
  PICKER_POPOVER_CLASS,
} from "@/components/emoji-picker";
import { PickerGrid, type PickerSource } from "@/components/picker-grid";
import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTitle,
  PopoverTrigger,
} from "@/components/ui/popover";
import { EMOJI_FONT_FAMILY, isEmojiIcon } from "@/lib/emoji/emoji";
import {
  type IconCatalog,
  loadIconCatalog,
  RECENT_ICONS_KEY,
  searchIcons,
} from "@/lib/lucide/catalog";
import {
  type IconNode,
  LucideSvg,
  loadIconNodes,
  useIconNode,
} from "@/lib/lucide/icons";
import { addRecent, readRecent } from "@/lib/picker";

type Mode = "photo" | "icon" | "emoji";
const MODES: readonly { mode: Mode; label: string }[] = [
  { mode: "photo", label: "写真" },
  { mode: "icon", label: "アイコン" },
  { mode: "emoji", label: "絵文字" },
];

/** アイコンの代わりにプロフィール写真を選べるようにするとき (アカウントのアイコン) に渡すもの。 */
export type IconPickerPhoto = {
  /** 写真の URL。写真が無ければ null、取っている間は undefined。 */
  url: string | null | undefined;
  /** いま写真を出している (アイコンを選んでおらず、写真を使う設定)。 */
  selected: boolean;
  onSelect: () => void;
  /** 写真が無いときに出す説明と操作 (ログインし直すボタンなど)。 */
  missing?: ReactNode;
  /** 写真は利用者が載せた画像。 */
  uploaded?: boolean;
  /** 画像を選んで載せる。渡さなければ「画像を選ぶ」を出さない。 */
  onUpload?: (file: File) => void;
  /** 載せた画像を外す。 */
  onRemoveUpload?: () => void;
  /** 載せている・外している途中。 */
  busy?: boolean;
  /** 載せられなかったときなどの知らせ。 */
  error?: string | null;
};

/**
 * アカウントのアイコンを選ぶボタン。押すと、絵文字を選ぶ画面のように、
 * 検索欄・分類・最近使ったもの付きで、Lucide の全アイコンか全絵文字から選べる。
 */
export function IconPicker({
  value,
  onChange,
  labelledBy,
  colorClass,
  dotClass,
  colorStyle,
  emptyIcon,
  emptyLabel = "なし (色の点)",
  compact = false,
  photo,
}: {
  /** 選んでいるアイコンの名前か絵文字。null なら、アイコンなし (色の点)。 */
  value: string | null;
  onChange: (next: string | null) => void;
  /** このボタンの名前になる要素の id。 */
  labelledBy: string;
  /** 選んでいるアイコンに付ける文字色のクラス。 */
  colorClass?: string;
  /** アイコンなしのときに出す点の色のクラス。 */
  dotClass?: string;
  /** 上の 2 つのクラスが CSS 変数を使うときの、変数の値。 */
  colorStyle?: CSSProperties;
  /** アイコンなしのときに、点の代わりに出すもの (既定のアイコン) と、その呼び名。 */
  emptyIcon?: ReactNode;
  emptyLabel?: string;
  /** ボタンをアイコンだけの正方形にする (文字と下矢印を出さない)。 */
  compact?: boolean;
  /**
   * プロフィール写真も選べるようにする。value が null で photo.selected なら写真を出している。
   * そのときの「アイコンを外す」は onChange(null) で知らせる (写真もやめて色の点にする)。
   */
  photo?: IconPickerPhoto;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const emoji = value !== null && isEmojiIcon(value) ? value : null;
  const photoShown =
    value === null && photo?.selected === true && Boolean(photo.url);
  const initialMode = (): Mode =>
    emoji ? "emoji" : value === null && photo?.selected ? "photo" : "icon";
  const [mode, setMode] = useState<Mode>(initialMode);
  const inputRef = useRef<HTMLInputElement>(null);
  const node = useIconNode(emoji ? null : value);
  const modes = photo ? MODES : MODES.filter((item) => item.mode !== "photo");

  const choose = (next: string | null) => {
    setOpen(false);
    // 写真を出しているときの「アイコンを外す」は、値が null のままでも知らせる (写真をやめる)。
    if (next !== value || (next === null && photoShown)) onChange(next);
  };
  const remove = (
    <Button
      variant="ghost"
      size="xs"
      className="max-sm:h-10 max-sm:px-3 max-sm:text-sm"
      disabled={value === null && !photoShown}
      onClick={() => choose(null)}
    >
      アイコンを外す
    </Button>
  );
  const dot = (
    <span
      className={cn(
        "size-2.5 rounded-full",
        dotClass ?? "bg-muted-foreground/60",
      )}
    />
  );

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        // 開くたびに、いま選んでいるものの側を出す。
        if (next) setMode(initialMode());
        setOpen(next);
      }}
    >
      <PopoverTrigger
        render={
          <Button
            variant="outline"
            size="sm"
            id={`${id}-trigger`}
            aria-labelledby={`${labelledBy} ${id}-trigger`}
            style={colorStyle}
            className={
              compact
                ? "size-9 shrink-0 p-0 font-normal pointer-coarse:size-11"
                : "max-w-full justify-start gap-2 font-normal"
            }
          />
        }
      >
        <span
          aria-hidden="true"
          className={cn(
            "flex size-4 shrink-0 items-center justify-center",
            colorClass,
          )}
        >
          {photoShown && photo?.url ? (
            // biome-ignore lint/performance/noImgElement: 取得済みの blob を表示するだけなので、画像の最適化は要らない
            <img
              src={photo.url}
              alt=""
              draggable={false}
              className="size-4 rounded-sm object-cover"
            />
          ) : emoji ? (
            <span
              className="text-sm leading-none"
              style={{ fontFamily: EMOJI_FONT_FAMILY }}
            >
              {emoji}
            </span>
          ) : node ? (
            <LucideSvg node={node} className="size-4" />
          ) : (
            (emptyIcon ?? (
              <span className={cn("size-2 rounded-full", dotClass)} />
            ))
          )}
        </span>
        <span className={compact ? "sr-only" : "truncate"}>
          {photoShown
            ? "写真"
            : emoji
              ? "絵文字"
              : value
                ? "アイコン"
                : emptyLabel}
        </span>
        {!compact && (
          <ChevronDownIcon
            className="text-muted-foreground"
            aria-hidden="true"
          />
        )}
      </PopoverTrigger>
      <PopoverContent
        align="start"
        initialFocus={inputRef}
        style={colorStyle}
        className={PICKER_POPOVER_CLASS}
      >
        <PopoverTitle className="sm:sr-only">アイコンを選ぶ</PopoverTitle>
        <div
          role="tablist"
          aria-label="選ぶものの種類"
          className="flex shrink-0 gap-1 px-2 pt-2"
        >
          {modes.map((item) => (
            <button
              key={item.mode}
              type="button"
              role="tab"
              aria-selected={mode === item.mode}
              onClick={() => {
                setMode(item.mode);
                // 中身が入れ替わった後に、検索欄へフォーカスを戻す。
                requestAnimationFrame(() => inputRef.current?.focus());
              }}
              className={cn(
                "h-7 flex-1 rounded-md font-medium text-muted-foreground text-xs max-sm:h-10 max-sm:text-sm outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                mode === item.mode && "bg-muted text-foreground",
              )}
            >
              {item.label}
            </button>
          ))}
        </div>
        {mode === "photo" && photo ? (
          <PhotoPanel
            photo={photo}
            selected={photoShown}
            actions={remove}
            onChoose={() => {
              setOpen(false);
              if (!photoShown) photo.onSelect();
            }}
          />
        ) : mode === "icon" ? (
          <LucidePickerPanel
            value={emoji ? null : value}
            inputRef={inputRef}
            colorClass={colorClass}
            emptyPreview={dot}
            actions={remove}
            onChoose={choose}
          />
        ) : (
          <EmojiPickerPanel
            value={emoji}
            inputRef={inputRef}
            actions={remove}
            onChoose={choose}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}

/** プロフィール写真を選ぶ画面の中身。 */
function PhotoPanel({
  photo,
  selected,
  actions,
  onChoose,
}: {
  photo: IconPickerPhoto;
  selected: boolean;
  actions: ReactNode;
  onChoose: () => void;
}) {
  const fileRef = useRef<HTMLInputElement>(null);
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-1 flex-col items-center justify-center gap-3 p-4 text-center">
        {photo.url ? (
          <>
            <button
              type="button"
              aria-pressed={selected}
              aria-label="プロフィール写真を使う"
              onClick={onChoose}
              className={cn(
                "size-20 overflow-hidden rounded-xl outline-none ring-offset-2 ring-offset-popover transition-shadow focus-visible:ring-2 focus-visible:ring-ring",
                selected && "ring-2 ring-primary",
              )}
            >
              {/* biome-ignore lint/performance/noImgElement: 取得済みの blob を表示するだけなので、画像の最適化は要らない */}
              <img
                src={photo.url}
                alt=""
                draggable={false}
                className="size-full object-cover"
              />
            </button>
            <p className="text-muted-foreground text-xs max-sm:text-sm">
              {photo.uploaded
                ? selected
                  ? "選んだ画像を使っています。"
                  : "選んだ画像をアイコンにします。"
                : selected
                  ? "プロフィール写真を使っています。"
                  : "アカウントのプロフィール写真をアイコンにします。"}
            </p>
            {!selected && (
              <Button size="sm" className="max-sm:h-10" onClick={onChoose}>
                写真を使う
              </Button>
            )}
          </>
        ) : photo.url === undefined ? (
          <p className="text-muted-foreground text-xs max-sm:text-sm">
            写真を読み込んでいます…
          </p>
        ) : (
          (photo.missing ?? (
            <p className="text-muted-foreground text-xs max-sm:text-sm">
              このアカウントにはプロフィール写真がありません。
            </p>
          ))
        )}
        {photo.error && (
          <p role="alert" className="text-destructive text-xs max-sm:text-sm">
            {photo.error}
          </p>
        )}
        {(photo.onUpload || (photo.uploaded && photo.onRemoveUpload)) && (
          <div className="flex flex-wrap justify-center gap-2">
            {photo.onUpload && (
              <Button
                variant="outline"
                size="sm"
                className="max-sm:h-10"
                disabled={photo.busy}
                onClick={() => fileRef.current?.click()}
              >
                {photo.uploaded ? "別の画像を選ぶ" : "画像を選ぶ"}
              </Button>
            )}
            {photo.uploaded && photo.onRemoveUpload && (
              <Button
                variant="ghost"
                size="sm"
                className="max-sm:h-10"
                disabled={photo.busy}
                onClick={photo.onRemoveUpload}
              >
                選んだ画像を外す
              </Button>
            )}
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/gif,image/webp"
              hidden
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = "";
                if (file) photo.onUpload?.(file);
              }}
            />
          </div>
        )}
      </div>
      <div className="flex h-11 shrink-0 items-center justify-end border-t px-2">
        {actions}
      </div>
    </div>
  );
}

/** Lucide の全アイコンから選ぶ画面の中身。 */
function LucidePickerPanel({
  value,
  inputRef,
  colorClass,
  emptyPreview,
  actions,
  onChoose,
}: {
  value: string | null;
  inputRef: RefObject<HTMLInputElement | null>;
  colorClass?: string;
  emptyPreview: ReactNode;
  actions: ReactNode;
  onChoose: (name: string) => void;
}) {
  const [data, setData] = useState<{
    catalog: IconCatalog;
    nodes: Readonly<Record<string, IconNode>>;
  } | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [recent] = useState(() => readRecent(RECENT_ICONS_KEY));

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt は「もう一度試す」で読み込み直すための合図
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    Promise.all([loadIconCatalog(), loadIconNodes()])
      .then(([catalog, nodes]) => {
        if (!cancelled) setData({ catalog, nodes });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const source = useMemo<PickerSource | null>(() => {
    if (!data) return null;
    const { catalog, nodes } = data;
    const render = (name: string) => {
      const node = nodes[name];
      return node ? <LucideSvg node={node} /> : null;
    };
    return {
      tabs: catalog.categories.map((category) => ({
        id: category.name,
        label: category.label,
        icon: render(category.icon),
      })),
      sections: catalog.categories.map((category) => ({
        id: category.name,
        label: category.label,
        items: category.icons,
      })),
      has: (name) => catalog.names.has(name),
      search: (query) => searchIcons(catalog, query),
      render,
      label: (name) => name,
    };
  }, [data]);

  return (
    <PickerGrid
      source={source}
      failed={failed}
      onRetry={() => setAttempt((count) => count + 1)}
      value={value}
      recent={recent}
      inputRef={inputRef}
      searchLabel="アイコンを探す"
      placeholder="アイコンを探す (例: mail、家、動物)"
      listLabel="アイコン"
      emptyHint="英語の名前でもお試しください。"
      emptyLabel="アイコンなし (色の点)"
      emptyPreview={emptyPreview}
      currentClass={colorClass}
      actions={actions}
      onChoose={(name) => {
        addRecent(RECENT_ICONS_KEY, name);
        onChoose(name);
      }}
    />
  );
}
