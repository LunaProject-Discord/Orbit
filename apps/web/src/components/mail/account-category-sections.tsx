"use client";

/**
 * 設定の一覧でアカウントを並べるとき、サイドバーのカテゴリごとに分けて見出しを付ける。
 * 並びは渡した順 (サイドバーと同じ順、sidebarAccountOrder) のまま。カテゴリが 1 つも無ければ
 * 今までどおり 1 つのまとまりで出す。
 */

import { Fragment, type ReactNode } from "react";
import type { Account } from "@/lib/api";
import {
  type AccountCategorySection,
  sectionsByCategory,
  useSidebarOrder,
} from "@/lib/sidebar-categories";

export function AccountCategorySections<T>({
  items,
  accountOf,
  children,
}: {
  items: readonly T[];
  /** 項目がどのアカウントの位置に属するか。 */
  accountOf: (item: T) => Pick<Account, "id" | "mailEnabled">;
  /** 1 つのまとまりの中身 (枠付きの一覧など)。 */
  children: (items: T[], section: AccountCategorySection<T>) => ReactNode;
}) {
  const order = useSidebarOrder();
  const sections = sectionsByCategory(
    items,
    accountOf,
    order?.categories ?? [],
  );
  return sections.map((section) =>
    section.category ? (
      <div
        key={section.key}
        className="flex flex-col gap-1.5"
        data-account-category={section.category.id}
      >
        <h4 className="truncate px-1 font-medium text-muted-foreground text-xs">
          {section.category.name}
        </h4>
        {children(section.items, section)}
      </div>
    ) : (
      <Fragment key={section.key}>{children(section.items, section)}</Fragment>
    ),
  );
}

/** アカウントそのものを並べるときの accountOf。 */
export function sameAccount(account: Account): Account {
  return account;
}
