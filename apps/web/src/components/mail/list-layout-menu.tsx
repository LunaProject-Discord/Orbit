"use client";

import {
  EllipsisIcon,
  LayoutListIcon,
  PanelBottomIcon,
  PanelRightIcon,
  SquareArrowOutUpRightIcon,
  Table2Icon,
} from "lucide-react";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { isDesktopApp } from "@/lib/desktop/app";
import {
  type MessagePlace,
  messagePlace,
  messagePlacePatch,
  type Preferences,
  updatePreferences,
} from "@/lib/preferences";

/**
 * 一覧の見出しの「…」のメニュー。一覧の表示 (カード / テーブル) と、
 * 開いたメールを表示する場所 (右 / 下、デスクトップ版では新しいウィンドウも) を選ぶ。
 */
export function ListLayoutMenu({
  listLayout,
  readingPane,
  messageInNewWindow,
  showReadingPane,
  className,
}: {
  listLayout: Preferences["listLayout"];
  readingPane: Preferences["readingPane"];
  messageInNewWindow: boolean;
  /** メールを表示する場所を選べるか (一覧とメールを並べる広い画面だけ)。 */
  showReadingPane: boolean;
  className?: string;
}) {
  const desktop = isDesktopApp();
  return (
    <DropdownMenu>
      <Hint label="表示の設定">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="表示の設定"
              className={className}
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuRadioGroup
          value={listLayout}
          onValueChange={(value) =>
            updatePreferences({
              listLayout: value as Preferences["listLayout"],
            })
          }
        >
          <DropdownMenuLabel>一覧の表示</DropdownMenuLabel>
          <DropdownMenuRadioItem value="cards" closeOnClick>
            <LayoutListIcon />
            カード
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="table" closeOnClick>
            <Table2Icon />
            テーブル
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
        {showReadingPane && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuRadioGroup
              value={messagePlace({ readingPane, messageInNewWindow }, desktop)}
              onValueChange={(value) =>
                updatePreferences(messagePlacePatch(value as MessagePlace))
              }
            >
              <DropdownMenuLabel>メールを表示する場所</DropdownMenuLabel>
              <DropdownMenuRadioItem value="right" closeOnClick>
                <PanelRightIcon />
                一覧の右
              </DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="bottom" closeOnClick>
                <PanelBottomIcon />
                一覧の下
              </DropdownMenuRadioItem>
              {desktop && (
                <DropdownMenuRadioItem value="window" closeOnClick>
                  <SquareArrowOutUpRightIcon />
                  新しいウィンドウ
                </DropdownMenuRadioItem>
              )}
            </DropdownMenuRadioGroup>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
