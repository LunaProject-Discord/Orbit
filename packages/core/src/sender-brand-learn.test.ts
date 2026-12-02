import { afterEach, describe, expect, it } from "vitest";
import {
  bareDisplayName,
  displayNameMismatch,
  normalizeDisplayName,
} from "./sender-auth.js";
import {
  type LearnedBrand,
  learnBrands,
  organizationCore,
  withLearnedBrands,
} from "./sender-brand-learn.js";
import {
  parseBrandList,
  SENDER_BRAND_LIST_FORMAT,
} from "./sender-brand-list.js";
import { BUILTIN_BRAND_LIST, setActiveBrands } from "./sender-brands.js";

afterEach(() => setActiveBrands(null));

const curated = BUILTIN_BRAND_LIST.brands;
const mark = {
  domain: "shop.example.com",
  organization: "株式会社イグザンプル商店",
};

describe("bareDisplayName", () => {
  it("先頭の飾りと囲みを除く", () => {
    const bare = (value: string) =>
      bareDisplayName(normalizeDisplayName(value));
    expect(bare("【重要】 SBI証券")).toBe("sbi証券");
    expect(bare("[お知らせ]【重要】Example  Shop")).toBe("example shop");
    expect(bare('"Example Shop"')).toBe("example shop");
    expect(bare("「Example Shop」")).toBe("example shop");
    expect(bare("Example Shop (公式)")).toBe("example shop (公式)");
    // 飾りだけの名前は、囲みを外した中身になる。
    expect(bare("【重要】")).toBe("重要");
  });
});

describe("organizationCore", () => {
  it("会社の種類の語を除く", () => {
    expect(organizationCore("株式会社SBI証券")).toBe("sbi証券");
    expect(organizationCore("イグザンプル株式会社")).toBe("イグザンプル");
    expect(organizationCore("Amazon.com, Inc.")).toBe("amazon.com");
    expect(organizationCore("Example Shop Co., Ltd.")).toBe("example shop");
    expect(organizationCore("Example Holdings LLC")).toBe("example holdings");
    // 語の途中は削らない。短すぎる名前は使わない。
    expect(organizationCore("Zentag")).toBe("zentag");
    expect(organizationCore("AB Inc.")).toBeNull();
    expect(organizationCore("株式会社")).toBeNull();
  });
});

describe("learnBrands", () => {
  it("証明書で確かめたドメインから届いた表示名のうち、社名かドメインの名前を含むものを覚える", () => {
    const learned = learnBrands(
      [mark],
      [
        { domain: "mail.shop.example.com", name: "イグザンプル商店", count: 5 },
        {
          domain: "shop.example.com",
          name: "【重要】イグザンプル商店",
          count: 1,
        },
        {
          domain: "shop.example.com",
          name: "イグザンプル商店 サポート",
          count: 2,
        },
        // どの会社も使う名前、1 通だけの名前、ほかのドメインの名前は覚えない。
        { domain: "shop.example.com", name: "お知らせ", count: 9 },
        { domain: "shop.example.com", name: "イグザンプル商店 採用", count: 1 },
        { domain: "other.example.net", name: "イグザンプル商店", count: 9 },
      ],
      curated,
    );
    expect(learned).toEqual([
      {
        organization: "株式会社イグザンプル商店",
        label: "イグザンプル商店",
        names: ["イグザンプル商店", "イグザンプル商店 サポート"],
        domains: ["example.com"],
        match: "exact",
      },
    ]);
  });

  it("ドメインの名前を含む表示名も覚える (社名と表示名が違う会社)", () => {
    const learned = learnBrands(
      [
        {
          domain: "exshop.example.jp",
          organization: "Example Retail Holdings, Inc.",
        },
      ],
      [{ domain: "exshop.example.jp", name: "example Online", count: 3 }],
      curated,
    );
    expect(learned[0]).toMatchObject({
      label: "example Online",
      names: ["example online"],
      domains: ["example.jp"],
    });
  });

  it("表示名を確かめられない組織、手で管理する一覧にあるドメインの組織は足さない", () => {
    expect(learnBrands([mark], [], curated)).toEqual([]);
    expect(
      learnBrands(
        [mark],
        [{ domain: "shop.example.com", name: "サポート", count: 9 }],
        curated,
      ),
    ).toEqual([]);
    expect(
      learnBrands(
        [{ domain: "amazon.co.jp", organization: "Amazon.com, Inc." }],
        [{ domain: "amazon.co.jp", name: "Amazon.co.jp", count: 9 }],
        curated,
      ),
    ).toEqual([]);
  });

  it("覚えた組織は消さず、名前とドメインを足す", () => {
    const existing: LearnedBrand[] = [
      {
        organization: "株式会社イグザンプル商店",
        label: "イグザンプル商店",
        names: ["イグザンプル商店"],
        domains: ["example.com"],
        match: "exact",
      },
    ];
    // 証明書もメールも無くなっても残る。
    expect(learnBrands([], [], curated, existing)).toEqual(existing);
    const more = learnBrands(
      [
        mark,
        { domain: "example-shop.jp", organization: "株式会社イグザンプル商店" },
      ],
      [
        {
          domain: "example-shop.jp",
          name: "イグザンプル商店 ポイント",
          count: 2,
        },
      ],
      curated,
      existing,
    );
    expect(more).toEqual([
      {
        ...existing[0],
        names: ["イグザンプル商店", "イグザンプル商店 ポイント"],
        domains: ["example.com", "example-shop.jp"],
      },
    ]);
    // 手で管理する一覧に入ったら、自動で足した方は外す。
    expect(
      learnBrands(
        [],
        [],
        [{ label: "X", names: ["x shop"], domains: ["example.com"] }],
        existing,
      ),
    ).toEqual([]);
  });
});

describe("自動で足した組織での判定", () => {
  it("表示名の全体が一致したときだけ当てる", () => {
    const learned = learnBrands(
      [mark],
      [{ domain: "shop.example.com", name: "イグザンプル商店", count: 5 }],
      curated,
    );
    const brands = withLearnedBrands(curated, learned);
    // 保存した一覧として読める。
    expect(
      parseBrandList({ format: SENDER_BRAND_LIST_FORMAT, revision: 1, brands }),
    ).toMatchObject({ ok: true });
    setActiveBrands(brands);
    expect(displayNameMismatch("イグザンプル商店", "a@evil.example.net")).toBe(
      "イグザンプル商店",
    );
    expect(
      displayNameMismatch("【重要】イグザンプル商店", "a@evil.example.net"),
    ).toBe("イグザンプル商店");
    // 本物のドメインと、名前を含むだけの別の表示名には当てない。
    expect(
      displayNameMismatch("イグザンプル商店", "a@shop.example.com"),
    ).toBeNull();
    expect(
      displayNameMismatch("イグザンプル商店街 振興会", "a@evil.example.net"),
    ).toBeNull();
    // 手で管理する一覧は、これまでどおり語を含めば当てる。
    expect(displayNameMismatch("Amazon サポート", "a@evil.example.net")).toBe(
      "Amazon",
    );
  });
});
