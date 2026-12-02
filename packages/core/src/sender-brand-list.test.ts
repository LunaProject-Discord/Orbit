import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import {
  checkSender,
  displayNameMismatch,
  reapplyNameMismatch,
} from "./sender-auth.js";
import {
  brandChanges,
  DEFAULT_SENDER_BRAND_LIST_URL,
  parseBrandList,
  parseBrandListText,
  SENDER_BRAND_LIST_FORMAT,
  storedBrands,
} from "./sender-brand-list.js";
import {
  activeBrands,
  BUILTIN_BRAND_LIST,
  brandOfficialDomains,
  setActiveBrands,
} from "./sender-brands.js";

const list = (brands: unknown, extra: Record<string, unknown> = {}) => ({
  format: SENDER_BRAND_LIST_FORMAT,
  revision: 3,
  brands,
  ...extra,
});
const shop = {
  label: "Example Shop",
  names: ["example shop", "イグザンプル"],
  domains: ["shop.example.com", "example.co.jp"],
};

afterEach(() => setActiveBrands(null));

describe("組み込みの一覧 (sender-brands.json)", () => {
  const file = fileURLToPath(new URL("./sender-brands.json", import.meta.url));

  it("取得した一覧と同じ確認を通り、整えても変わらない", () => {
    const result = parseBrandListText(readFileSync(file, "utf8"));
    expect(result).toEqual({ ok: true, list: BUILTIN_BRAND_LIST });
  });

  it("アプリを出し直さずに足した組織 (版 2) も判定する", () => {
    expect(displayNameMismatch("セゾンカード", "info@evil.example.net")).toBe(
      "セゾンカード",
    );
    expect(
      displayNameMismatch("セゾンカード", "info@mail.saisoncard.co.jp"),
    ).toBeNull();
    expect(
      displayNameMismatch("American Express", "a@welcome.aexp.com"),
    ).toBeNull();
    expect(displayNameMismatch("AMEX", "a@evil.example.net")).toBe(
      "アメリカン・エキスプレス",
    );
    expect(
      displayNameMismatch("東京電力エナジーパートナー", "x@tepco.co.jp"),
    ).toBeNull();
    expect(displayNameMismatch("SBI証券", "x@evil.example.net")).toBe(
      "SBI証券",
    );
    // 「SBI」だけでは当てない (SBI 新生銀行など別の会社がある)。
    expect(
      displayNameMismatch("SBI新生銀行", "x@sbishinseibank.co.jp"),
    ).toBeNull();
  });

  it("標準の取得元は、リポジトリの同じファイルを指す (場所を変えると配布済みのサーバーが読めなくなる)", () => {
    expect(existsSync(file)).toBe(true);
    expect(DEFAULT_SENDER_BRAND_LIST_URL).toBe(
      "https://raw.githubusercontent.com/LunaProject-Discord/Orbit/main/packages/core/src/sender-brands.json",
    );
  });
});

describe("parseBrandList", () => {
  it("語とドメインをそろえて読む", () => {
    const result = parseBrandList(
      list([
        {
          label: " Example Shop ",
          names: ["Ｅｘａｍｐｌｅ  Shop", "example shop", "イグザンプル"],
          domains: ["Shop.Example.com.", "example.co.jp", "shop.example.com"],
          note: "知らない項目は読み飛ばす",
        },
      ]),
    );
    expect(result).toEqual({ ok: true, list: { revision: 3, brands: [shop] } });
  });

  it("読めない一覧は、丸ごと断る", () => {
    const bad: [unknown, RegExp][] = [
      [null, /形が違います/],
      [[shop], /形が違います/],
      [list([shop], { format: 2 }), /書式/],
      [list([shop], { format: undefined }), /書式/],
      [list([shop], { revision: 0 }), /版/],
      [list([shop], { revision: "3" }), /版/],
      [list([]), /組織がありません/],
      [list("x"), /組織がありません/],
      [list([shop, "x"]), /2 番目/],
      [list([{ ...shop, label: " " }]), /名前/],
      [list([{ ...shop, names: [] }]), /探す語/],
      // 1 文字の語は、関係のない表示名にも当たってしまう。
      [list([{ ...shop, names: ["楽"] }]), /2〜100 文字/],
      [list([{ ...shop, names: [1] }]), /2〜100 文字/],
      [list([{ ...shop, domains: [] }]), /ドメイン/],
      // 末尾そのもの (どのドメインも本物とみなしてしまう)、知られていない末尾、アドレス。
      [list([{ ...shop, domains: ["co.jp"] }]), /「co.jp」は使えません/],
      [list([{ ...shop, domains: ["com"] }]), /使えません/],
      [list([{ ...shop, domains: ["shop.invalidtld"] }]), /使えません/],
      [list([{ ...shop, domains: ["a@example.com"] }]), /使えません/],
      [list([{ ...shop, domains: ["https://example.com"] }]), /使えません/],
      [list([shop, { ...shop }]), /2 回/],
    ];
    for (const [value, error] of bad) {
      const result = parseBrandList(value);
      expect(result.ok, JSON.stringify(value)).toBe(false);
      if (!result.ok) expect(result.error).toMatch(error);
    }
    expect(parseBrandListText("<html>404</html>")).toEqual({
      ok: false,
      error: "JSON として読めません。",
    });
  });

  it("保存した一覧を読む (形が違えば null)", () => {
    expect(storedBrands([shop])).toEqual([shop]);
    expect(storedBrands([])).toBeNull();
    expect(storedBrands({})).toBeNull();
  });
});

describe("brandChanges", () => {
  const other = {
    label: "Other",
    names: ["other"],
    domains: ["other.example.com"],
  };

  it("足した・消した・変えた組織の名前と語を返す", () => {
    expect(brandChanges([shop, other], [shop, other])).toEqual({
      labels: [],
      names: [],
    });
    // 並びが変わっただけなら、変わっていない。
    expect(
      brandChanges([shop], [{ ...shop, domains: [...shop.domains].reverse() }])
        .labels,
    ).toEqual([]);
    // 足した。
    expect(brandChanges([shop], [shop, other])).toEqual({
      labels: ["Other"],
      names: ["other"],
    });
    // 消した。
    expect(brandChanges([shop, other], [shop])).toEqual({
      labels: ["Other"],
      names: ["other"],
    });
    // 語を入れ替えた (前の語と後の語の両方が対象)。
    const changed = brandChanges(
      [shop],
      [{ ...shop, names: ["example shop", "exshop"] }],
    );
    expect(changed.labels).toEqual(["Example Shop"]);
    expect(changed.names.sort()).toEqual(
      ["example shop", "exshop", "イグザンプル"].sort(),
    );
    // ドメインを足した。
    expect(
      brandChanges(
        [shop],
        [{ ...shop, domains: [...shop.domains, "exshop.example.net"] }],
      ).labels,
    ).toEqual(["Example Shop"]);
  });
});

describe("判定に使う一覧の入れ替え", () => {
  it("入れ替えた一覧で判定し、null で組み込みの一覧に戻す", () => {
    expect(activeBrands()).toBe(BUILTIN_BRAND_LIST.brands);
    expect(displayNameMismatch("Example Shop", "info@evil.example.net")).toBe(
      null,
    );
    setActiveBrands([shop]);
    expect(displayNameMismatch("Example Shop", "info@evil.example.net")).toBe(
      "Example Shop",
    );
    expect(brandOfficialDomains("Example Shop")).toEqual(shop.domains);
    // 入れ替えた一覧に無い組織は、判定しない。
    expect(displayNameMismatch("Amazon", "info@evil.example.net")).toBeNull();
    setActiveBrands(null);
    expect(displayNameMismatch("Amazon", "info@evil.example.net")).toBe(
      "Amazon",
    );
  });

  it("会社やサービスを名乗るときは、判定に使った公式のドメインを結果に残す", () => {
    setActiveBrands([
      {
        ...shop,
        domains: [
          "a.example.com",
          "b.example.net",
          "c.example.org",
          "d.example.jp",
          "e.example.de",
          "f.example.fr",
        ],
      },
    ]);
    const check = checkSender(
      { name: "Example Shop", address: "info@evil.example.io" },
      null,
    );
    expect(check.warnings).toEqual(["name_mismatch"]);
    expect(check.claimed).toBe("Example Shop");
    // 先頭の 5 つまで。
    expect(check.claimedDomains).toEqual([
      "a.example.com",
      "b.example.net",
      "c.example.org",
      "d.example.jp",
      "e.example.de",
    ]);
    // アドレスやドメインを名乗るとき、食い違いが無いときには付けない。
    expect(
      "claimedDomains" in
        checkSender(
          { name: "example.org", address: "a@evil.example.io" },
          null,
        ),
    ).toBe(false);
    expect(
      "claimedDomains" in
        checkSender({ name: "Someone", address: "a@evil.example.io" }, null),
    ).toBe(false);
  });
});

describe("reapplyNameMismatch", () => {
  const from = {
    name: "Example Shop",
    address: "info@mail.exshop.example.net",
  };
  const flagged = () => {
    setActiveBrands([shop]);
    return checkSender(from, null);
  };

  it("公式のドメインが足されたら、名前の食い違いだけを外す", () => {
    const before = {
      ...flagged(),
      warnings: ["no_auth" as const, "name_mismatch" as const],
      ignoredAuthservId: "mx.other.example",
    };
    setActiveBrands([
      { ...shop, domains: [...shop.domains, "exshop.example.net"] },
    ]);
    expect(reapplyNameMismatch(before, from)).toEqual({
      verified: false,
      warnings: ["no_auth"],
      claimed: null,
      version: before.version,
      ignoredAuthservId: "mx.other.example",
    });
  });

  it("組織が足されたら、名前の食い違いを付ける", () => {
    const before = checkSender(from, null);
    expect(before.warnings).toEqual([]);
    setActiveBrands([shop]);
    expect(reapplyNameMismatch(before, from)).toEqual({
      ...before,
      warnings: ["name_mismatch"],
      claimed: "Example Shop",
      claimedDomains: shop.domains,
    });
  });

  it("結果が変わらなければ null。公式のドメインだけが変わったときは書き直す", () => {
    const before = flagged();
    expect(reapplyNameMismatch(before, from)).toBeNull();
    // 公式のドメインを記録する前の結果には、ドメインを足す。
    const { claimedDomains: _, ...old } = before;
    expect(reapplyNameMismatch(old, from)?.claimedDomains).toEqual(
      shop.domains,
    );
    setActiveBrands([{ ...shop, domains: ["example.co.jp"] }]);
    expect(reapplyNameMismatch(before, from)?.claimedDomains).toEqual([
      "example.co.jp",
    ]);
    // 表示名の中のアドレスの食い違いは、一覧に関係なくそのまま。
    const token = checkSender(
      { name: "a@example.org", address: "a@evil.example.io" },
      null,
    );
    expect(
      reapplyNameMismatch(token, {
        name: "a@example.org",
        address: "a@evil.example.io",
      }),
    ).toBeNull();
  });
});
