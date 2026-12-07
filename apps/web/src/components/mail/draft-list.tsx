"use client";

import { cn } from "cn";
import { PaperclipIcon, PenSquareIcon, Trash2Icon } from "lucide-react";
import type { ReactNode, RefObject } from "react";
import { Hint } from "@/components/hint";
import { ExactTime } from "@/components/mail/exact-time";
import {
  avatarSize,
  avatarTop,
  checkboxTop,
  previewClamp,
  rowPadding,
} from "@/components/mail/message-list";
import {
  BAND_ROW_ATTRIBUTE,
  domBandRows,
  RubberBandBox,
  useRubberBand,
} from "@/components/mail/rubber-band";
import { SenderSelectButton } from "@/components/mail/sender-select-button";
import { SwipeRow } from "@/components/mail/swipe-row";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Skeleton } from "@/components/ui/skeleton";
import type { Account, ServerDraft } from "@/lib/api";
import { useDateStyle } from "@/lib/date-format-settings";
import { addressLabel, formatListDate } from "@/lib/format";
import { skipsDeleteConfirm } from "@/lib/permanent-delete";
import { usePreferences } from "@/lib/preferences";
import { shortcutLabels } from "@/lib/shortcuts";
import type { SwipeOutcome } from "@/lib/swipe";

type Props = {
  /** 一覧をスクロールさせている要素。ドラッグでの範囲選択に使う。 */
  scrollRef: RefObject<HTMLElement | null>;
  /** サーバーに保存してある下書き。読み込み前は null。 */
  drafts: ServerDraft[] | null;
  accounts: Account[];
  /** 作成画面で開いている下書き。 */
  openId: string | null;
  onOpen: (draft: ServerDraft) => void;
  /**
   * 下書きを破棄する。複数選択した行の上の右クリックメニューからは、選んだすべてが対象。
   * skipConfirm は Shift を押しながらの操作 (複数でも確認を出さない)。
   */
  onDiscard: (ids: string[], skipConfirm: boolean) => void;
  /** チェックを付けた行 (複数選択)。 */
  checkedIds: ReadonlySet<string>;
  /** 選択中。行を押すとチェックを切り替える。 */
  selecting: boolean;
  /** 行のチェックを切り替える。range が true なら、直前に操作した行からこの行までを選ぶ。 */
  onToggleCheck: (id: string, range: boolean) => void;
  /** マウスのドラッグで範囲を選んだとき。渡さなければ、ドラッグでは選ばない。 */
  onBandSelect?: (next: Set<string>, anchor: string | null) => void;
  /** 複数のアカウントがあるときの、どのアカウントの下書きかを示すマークと名前。 */
  accountMark?: (accountId: string) => { mark: ReactNode; name: string } | null;
  /** 左右のスワイプで破棄するか (メールの一覧で「削除」にしている向き)。 */
  swipeDiscard?: { left: boolean; right: boolean };
};

/** スワイプで下書きを破棄するときの見た目。 */
const DISCARD_SWIPE: SwipeOutcome = {
  kind: "delete",
  label: "破棄",
  removes: true,
  input: null,
};

function recipientsOf(draft: ServerDraft): string {
  const all = [...draft.to.list, ...draft.cc.list, ...draft.bcc.list];
  if (all.length > 0) return `宛先: ${all.map(addressLabel).join("、")}`;
  // 確定していない入力途中の宛先も、手がかりとして出す。
  const typing = [draft.to.text, draft.cc.text, draft.bcc.text]
    .map((text) => text.trim())
    .filter(Boolean);
  return typing.length > 0 ? `宛先: ${typing.join("、")}` : "(宛先なし)";
}

/** 下書きの一覧。どの端末で書いたものも並び、選ぶと作成画面で続きを書ける。 */
export function DraftList({
  scrollRef,
  drafts,
  accounts,
  openId,
  onOpen,
  onDiscard,
  checkedIds,
  selecting,
  onToggleCheck,
  onBandSelect,
  accountMark,
  swipeDiscard,
}: Props) {
  const dateStyle = useDateStyle();
  const preferences = usePreferences();
  // マウスのドラッグで四角を描いて、掛かった行を選ぶ (メールの一覧と同じ)。
  const band = useRubberBand({
    scrollRef,
    enabled: onBandSelect !== undefined && (drafts?.length ?? 0) > 0,
    getRows: () => domBandRows(scrollRef.current),
    getSelected: () => checkedIds,
    onChange: (next, anchor) => onBandSelect?.(next, anchor),
  });
  if (drafts === null) {
    return (
      <div className="flex flex-col" aria-busy="true">
        <output className="sr-only">下書きを読み込み中</output>
        {["a", "b", "c"].map((key) => (
          <div key={key} className="flex flex-col gap-2 border-b px-4 py-3">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-3 w-full" />
          </div>
        ))}
      </div>
    );
  }
  if (drafts.length === 0) {
    return (
      <div className="flex flex-1 items-center justify-center p-8 text-center">
        <p className="text-muted-foreground text-sm">
          下書きはありません。書きかけのメールは自動でここに保存され、ほかの端末からも続きを書けます。
        </p>
      </div>
    );
  }
  // メールの一覧と同じく、差出人 (ここでは宛先) のアイコンがチェックボックスを兼ねる。
  const avatar = preferences.senderIconInList;
  return (
    <div className="relative flex flex-col">
      <RubberBandBox band={band} />
      <ul>
        {drafts.map((draft) => {
          const account = accounts.find((item) => item.id === draft.accountId);
          const subject = draft.subject.trim() || "(件名なし)";
          const checked = checkedIds.has(draft.id);
          const open = openId === draft.id;
          const mark = preferences.showAccountMark
            ? accountMark?.(draft.accountId)
            : undefined;
          const selectLabel = `${subject} を選択`;
          // 選んだ行の上で開いたメニューは、選んだすべての行が対象 (メールの一覧と同じ)。
          const targets =
            checked && checkedIds.size > 1
              ? drafts.filter((item) => checkedIds.has(item.id))
              : [draft];
          const firstRecipient =
            draft.to.list[0] ?? draft.cc.list[0] ?? draft.bcc.list[0];
          return (
            <ContextMenu lazy key={draft.id}>
              <ContextMenuTrigger
                render={
                  <li
                    {...{ [BAND_ROW_ATTRIBUTE]: draft.id }}
                    className="group/draft relative border-b"
                  />
                }
              >
                <SwipeRow
                  left={swipeDiscard?.left ? DISCARD_SWIPE : null}
                  right={swipeDiscard?.right ? DISCARD_SWIPE : null}
                  // 複数選択中は、行を押してチェックを切り替えるだけにする。
                  disabled={selecting}
                  wheel={preferences.trackpadSwipe}
                  onCommit={() => onDiscard([draft.id], true)}
                >
                  {avatar && (
                    <SenderSelectButton
                      address={firstRecipient}
                      check={null}
                      own
                      checked={checked}
                      label={selectLabel}
                      onToggle={(range) => onToggleCheck(draft.id, range)}
                      className={cn(
                        "absolute left-4 z-10",
                        avatarTop[preferences.density],
                        avatarSize[preferences.density],
                      )}
                    />
                  )}
                  {selecting && !avatar && (
                    <Checkbox
                      checked={checked}
                      aria-label={selectLabel}
                      // Shift を押しているかを知るため、切り替えは onClick で受ける。
                      onClick={(event) =>
                        onToggleCheck(draft.id, event.shiftKey)
                      }
                      className={cn(
                        "absolute left-4 z-10",
                        checkboxTop[preferences.density],
                      )}
                    />
                  )}
                  <button
                    type="button"
                    onClick={(event) => {
                      // Shift / Ctrl (Cmd) を押しながら、または選択中は、開かずにチェックを切り替える。
                      if (event.shiftKey) onToggleCheck(draft.id, true);
                      else if (selecting || event.ctrlKey || event.metaKey) {
                        onToggleCheck(draft.id, false);
                      } else onOpen(draft);
                    }}
                    aria-current={open ? "true" : undefined}
                    className={cn(
                      "flex w-full select-none items-start gap-3 px-4 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset",
                      rowPadding[preferences.density],
                      selecting && !avatar && "pl-11",
                      open && "bg-muted",
                      checked && "bg-primary/10 hover:bg-primary/15",
                    )}
                  >
                    {avatar && (
                      // アイコンは行の上に重ねたボタンが出すので、ここは場所だけ空けておく。
                      <span
                        aria-hidden="true"
                        className={cn(
                          "shrink-0",
                          avatarSize[preferences.density],
                        )}
                      />
                    )}
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate text-muted-foreground text-sm">
                          {recipientsOf(draft)}
                        </span>
                        <span className="flex-1" />
                        {preferences.showListIcons &&
                          draft.attachments.length > 0 && (
                            <PaperclipIcon
                              className="size-3.5 shrink-0 text-muted-foreground"
                              aria-label="添付ファイルあり"
                            />
                          )}
                        {mark && (
                          <Hint label={mark.name}>
                            <span
                              role="img"
                              aria-label={mark.name}
                              className="flex shrink-0"
                            >
                              {mark.mark}
                            </span>
                          </Hint>
                        )}
                        <ExactTime
                          value={draft.updatedAt}
                          className="shrink-0 text-muted-foreground text-xs tabular-nums"
                        >
                          {formatListDate(
                            draft.updatedAt,
                            new Date(),
                            dateStyle,
                          )}
                        </ExactTime>
                      </span>
                      {/* 右下の破棄ボタンと重ならないよう、2 行目からは右を空ける。 */}
                      <span
                        className={cn(
                          "flex min-w-0 flex-col gap-0.5",
                          !selecting && "pr-8",
                        )}
                      >
                        <span className="truncate text-sm">{subject}</span>
                        {draft.snippet && preferences.previewLines > 0 && (
                          <span
                            className={cn(
                              "text-muted-foreground text-xs",
                              previewClamp[preferences.previewLines],
                            )}
                          >
                            {draft.snippet}
                          </span>
                        )}
                        {accounts.length > 1 && account && !mark && (
                          <span className="truncate text-muted-foreground text-xs">
                            差出人: {account.displayName || account.email}
                          </span>
                        )}
                      </span>
                    </span>
                  </button>
                  {!selecting && (
                    <Hint label="下書きを破棄">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`下書き「${subject}」を破棄`}
                        onClick={() => onDiscard([draft.id], true)}
                        className="absolute right-2 bottom-1.5 z-10 opacity-0 focus-visible:opacity-100 group-hover/draft:opacity-100 pointer-coarse:opacity-100"
                      >
                        <Trash2Icon />
                      </Button>
                    </Hint>
                  )}
                </SwipeRow>
              </ContextMenuTrigger>
              <ContextMenuContent className="w-56">
                {targets.length === 1 && (
                  <>
                    <ContextMenuItem onClick={() => onOpen(draft)}>
                      <PenSquareIcon />
                      続きを書く
                    </ContextMenuItem>
                    <ContextMenuSeparator />
                  </>
                )}
                <ContextMenuItem
                  variant="destructive"
                  onClick={(event) =>
                    onDiscard(
                      targets.map((item) => item.id),
                      // 1 件は確認なし。複数は、Shift を押しながらなら確認を出さない。
                      targets.length === 1 || skipsDeleteConfirm(event),
                    )
                  }
                >
                  <Trash2Icon />
                  {targets.length > 1
                    ? `${targets.length} 件の下書きを破棄`
                    : "下書きを破棄"}
                  {/* Delete キーは、チェックを付けた行に効く。 */}
                  {checked && (
                    <ContextMenuShortcut>
                      {shortcutLabels.delete}
                    </ContextMenuShortcut>
                  )}
                </ContextMenuItem>
              </ContextMenuContent>
            </ContextMenu>
          );
        })}
      </ul>
    </div>
  );
}
