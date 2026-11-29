"use client";

import {
  CalendarDaysIcon,
  CalendarIcon,
  Columns3Icon,
  EllipsisIcon,
  Grid3x3Icon,
  ListIcon,
  type LucideIcon,
} from "lucide-react";
import { Hint } from "@/components/hint";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import type { CalendarView } from "@/lib/calendar/dates";

const ICONS: Partial<Record<CalendarView, LucideIcon>> = {
  day: CalendarIcon,
  "3day": Columns3Icon,
  month: CalendarDaysIcon,
  year: Grid3x3Icon,
  agenda: ListIcon,
};

/**
 * スマホのヘッダーの「…」のメニュー。表示 (日・3 日・月・年・一覧) を選ぶ。
 * 作りは Mail の一覧の「…」(ListLayoutMenu) と同じで、スマホ幅では下から出るシートになる。
 */
export function CalendarViewMenu({
  views,
  value,
  onChange,
}: {
  views: { value: CalendarView; label: string }[];
  value: CalendarView;
  onChange: (view: CalendarView) => void;
}) {
  return (
    <DropdownMenu>
      <Hint label="表示">
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="表示を切り替える"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
      </Hint>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuRadioGroup
          value={value}
          onValueChange={(next) => onChange(next as CalendarView)}
        >
          <DropdownMenuLabel>表示</DropdownMenuLabel>
          {views.map((view) => {
            const Icon = ICONS[view.value] ?? CalendarIcon;
            return (
              <DropdownMenuRadioItem
                key={view.value}
                value={view.value}
                closeOnClick
              >
                <Icon />
                {view.label}
              </DropdownMenuRadioItem>
            );
          })}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
