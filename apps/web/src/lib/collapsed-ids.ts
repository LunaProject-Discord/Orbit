import { useLayoutEffect, useState } from "react";

/**
 * 開いた一覧に付ける動き (上から少しずらしながら出す)。最初に描いたときではなく、
 * 押して開いたときだけ付ける (useCollapsedIds の opened)。
 */
export const EXPAND_ANIMATION =
  "animate-in fade-in-0 slide-in-from-top-1 duration-150";

/**
 * サイドバーで折りたたんだ項目 (アカウント・フォルダ・カレンダーのまとまり) の ID。
 * 端末ごとに localStorage の key へ覚えておき、開き直しても維持する。
 * メール (mail.sidebar-collapsed) とカレンダー (calendar.sidebar-collapsed) で同じ仕組みを使う。
 */
export function useCollapsedIds(key: string) {
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  /** 最後に押して開いた項目 (その中身だけを動かして出す)。 */
  const [opened, setOpened] = useState<string | null>(null);
  // 描く前に読む (useEffect だと、最初の 1 回だけすべて開いた一覧が見えてしまう)。
  useLayoutEffect(() => {
    try {
      const saved: unknown = JSON.parse(
        window.localStorage.getItem(key) ?? "[]",
      );
      if (Array.isArray(saved)) {
        setCollapsed(new Set(saved.filter((id) => typeof id === "string")));
      }
    } catch {
      // 読めなければ、すべて開いた状態で始める。
    }
  }, [key]);
  const toggle = (id: string) => {
    setOpened(collapsed.has(id) ? id : null);
    setCollapsed((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      try {
        window.localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // 保存できなくても、このページを開いている間は有効。
      }
      return next;
    });
  };
  return { collapsed, toggle, opened };
}
