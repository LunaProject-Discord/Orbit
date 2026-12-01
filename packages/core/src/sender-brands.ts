/**
 * なりすましの判定 (sender-auth の displayNameMismatch) に使う、有名な会社やサービスの名前と
 * 公式のドメインの一覧。画面 (Web) からも使うので、ほかのライブラリーに頼らない別のファイルにする。
 *
 * 一覧の本体は sender-brands.json。アプリに組み込むほか、サーバー (worker) が同じファイルを
 * リポジトリから 1 日 1 回取得して、アプリを出し直さなくても新しい一覧を使う
 * (docs/sender-auth.md の「組織の一覧の更新」、取得した内容の確認は sender-brand-list.ts)。
 */
import builtin from "./sender-brands.json" with { type: "json" };

/**
 * 有名な会社やサービスの名前と、そのメールが実際に使うドメイン (組織のドメイン)。
 * 表示名がこれらの名前なのに、アドレスが別のドメインなら、なりすましを疑う。
 * 英字の名前は単語として一致したときだけ当てはめる。
 */
export type Brand = {
  /** 画面に出す名前 (「Amazon」「国税庁」)。一覧の中で重ならない。 */
  label: string;
  /** 表示名から探す語 (NFKC にそろえた小文字)。 */
  names: string[];
  /** 公式のドメイン。組織のドメインが同じなら本物とみなす。 */
  domains: string[];
  /**
   * 語の当て方。省略時 (word) は、表示名の中に語があれば当てる。exact は、表示名の全体
   * (先頭の【重要】などの飾りを除く) が語と同じときだけ当てる。ほかの会社や一般の語にも
   * 当たる語と、サーバーが届いたメールから自動で足した組織に使う。
   */
  match?: "exact";
};

/** 一覧と、その版 (中身を変えるたびに 1 ずつ上げる番号)。 */
export type BrandList = { revision: number; brands: Brand[] };

/** アプリに組み込んだ一覧 (sender-brands.json)。取得した一覧が無いときに使う。 */
export const BUILTIN_BRAND_LIST: BrandList = {
  revision: builtin.revision,
  // JSON には根拠の URL (sources) もあるが、判定には使わない。
  brands: (builtin.brands as (Brand & { sources?: string[] })[]).map(
    ({ label, names, domains, match }) => ({
      label,
      names,
      domains,
      ...(match ? { match } : {}),
    }),
  ),
};

/** 一覧の状態 (GET /v1/sender-brands の応答。設定画面に出す)。 */
export type SenderBrandListStatus = {
  /** いま使っている一覧。fetched = サーバーが取得した一覧、builtin = 組み込みの一覧。 */
  source: "fetched" | "builtin";
  /** いま使っている一覧の組織の数 (自動で足した組織を含む)。 */
  count: number;
  /** count のうち、サーバーが届いたメールから自動で足した組織の数。古いサーバーには無い。 */
  learned?: number;
  /** サーバーが一覧を取得する設定か。 */
  updates: boolean;
  /** 最後に新しい内容を受け取った日時。まだ無ければ null。 */
  fetchedAt: string | null;
  /** 最後に取得元を確かめた日時 (変わっていなかったときも進む)。まだ無ければ null。 */
  checkedAt: string | null;
  /** 取得に失敗し続けているときの理由。 */
  lastError: string | null;
};

let active: Brand[] = BUILTIN_BRAND_LIST.brands;

/** いま判定に使う一覧。サーバーが取得した一覧を入れていなければ、組み込みの一覧。 */
export function activeBrands(): Brand[] {
  return active;
}

/**
 * 判定に使う一覧を入れ替える (worker が、取得した一覧を DB から読んで入れる)。
 * null なら組み込みの一覧に戻す。
 */
export function setActiveBrands(brands: Brand[] | null): void {
  active = brands ?? BUILTIN_BRAND_LIST.brands;
}

/**
 * displayNameMismatch が返した有名な会社やサービスの名前 (label) について、その公式のドメインを返す。
 * 会社やサービスの名前でなければ (表示名の中のアドレスやドメインなら) null。画面の説明に使う。
 * 判定したときのドメインが結果に残っていれば (SenderCheck の claimedDomains)、そちらを使うこと
 * (サーバーが新しい一覧で判定した名前は、アプリに組み込んだ一覧には無いことがある)。
 */
export function brandOfficialDomains(
  label: string | null | undefined,
): string[] | null {
  if (!label) return null;
  return active.find((brand) => brand.label === label)?.domains ?? null;
}
