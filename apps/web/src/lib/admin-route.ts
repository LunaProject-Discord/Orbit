/**
 * 管理画面の URL。/admin/<ページ> (例 /admin/invitations)。/admin だけならページを選んでいない状態
 * (広い画面では最初のページ、狭い画面ではページの一覧)。
 *
 * 管理画面は静的に書き出した 1 つのページ (admin.html) で、パスは画面が読み取る。
 * /admin/* に admin.html を返すのは配信する側 (deploy/Caddyfile、public/sw.js、app/not-found.tsx)。
 * 初回セットアップ (/admin/setup) は別のページなので、ここには含めない。
 */

/** 管理画面のページの分類。並びは画面に出す順。 */
export const ADMIN_GROUPS = ["members", "login", "admins"] as const;
export type AdminGroup = (typeof ADMIN_GROUPS)[number];

/** 分類ごとのページ。並びは画面に出す順。ページを足すときは admin-console.tsx にも足す。 */
export const ADMIN_PAGES = {
  members: ["users", "invitations", "registration"],
  login: ["password", "sso"],
  admins: ["admins", "account"],
} as const satisfies Record<AdminGroup, readonly string[]>;

export type AdminPage = (typeof ADMIN_PAGES)[AdminGroup][number];

export const ALL_ADMIN_PAGES: readonly AdminPage[] = ADMIN_GROUPS.flatMap(
  (group) => ADMIN_PAGES[group] as readonly AdminPage[],
);

/** 広い画面で、ページを選んでいないときに出すページ。 */
export const DEFAULT_ADMIN_PAGE: AdminPage = "users";

export const ADMIN_PATH = "/admin";

/** 以前の ?section=… の値と、いまのページの対応。 */
const LEGACY_SECTIONS: Record<string, AdminPage> = {
  users: "users",
  invitations: "invitations",
  sso: "sso",
  admins: "admins",
  security: "account",
};

function isAdminPage(value: string): value is AdminPage {
  return (ALL_ADMIN_PAGES as readonly string[]).includes(value);
}

export function adminPagePath(page: AdminPage | null): string {
  return page ? `${ADMIN_PATH}/${page}` : ADMIN_PATH;
}

/**
 * URL から開くページを読む。page が null ならページを選んでいない (/admin)。
 * canonical が null でなければ、その URL に書き換える (以前の ?section=… や、知らないページ)。
 */
export function parseAdminUrl(url: string): {
  page: AdminPage | null;
  canonical: string | null;
} {
  const parsed = new URL(url, "http://localhost");
  const rest = parsed.pathname
    .replace(/\/+$/, "")
    .slice(ADMIN_PATH.length)
    .replace(/^\/+/, "");
  const params = parsed.searchParams;
  const legacy = params.get("section");
  if (legacy !== null) params.delete("section");
  const search = params.toString();
  const withSearch = (path: string) =>
    `${path}${search ? `?${search}` : ""}${parsed.hash}`;

  if (rest === "") {
    const page = legacy ? (LEGACY_SECTIONS[legacy] ?? null) : null;
    return {
      page,
      canonical: legacy !== null ? withSearch(adminPagePath(page)) : null,
    };
  }
  if (isAdminPage(rest)) {
    return {
      page: rest,
      canonical: legacy !== null ? withSearch(adminPagePath(rest)) : null,
    };
  }
  // 知らないページ (古いブックマークなど) は、ページを選んでいない状態にする。
  return { page: null, canonical: withSearch(ADMIN_PATH) };
}

/** 管理画面のパスか (/admin/setup は別のページなので含めない)。 */
export function isAdminConsolePath(pathname: string): boolean {
  const path = pathname.replace(/\/+$/, "");
  if (path === "/admin/setup") return false;
  return path === ADMIN_PATH || path.startsWith(`${ADMIN_PATH}/`);
}
