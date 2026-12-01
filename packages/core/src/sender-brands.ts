/**
 * なりすましの判定 (sender-auth の displayNameMismatch) に使う、有名な会社やサービスの名前と
 * 公式のドメインの一覧。画面 (Web) からも使うので、ほかのライブラリーに頼らない別のファイルにする。
 */

/**
 * 有名な会社やサービスの名前と、そのメールが実際に使うドメイン (組織のドメイン)。
 * 表示名がこれらの名前なのに、アドレスが別のドメインなら、なりすましを疑う。
 * 英字の名前は単語として一致したときだけ当てはめる。
 */
export const BRANDS: { names: string[]; domains: string[]; label: string }[] = [
  {
    label: "Amazon",
    names: ["amazon", "アマゾン"],
    domains: [
      "amazon.co.jp",
      "amazon.com",
      "amazon.jp",
      "amazon.de",
      "amazon.co.uk",
    ],
  },
  {
    label: "Apple",
    names: ["apple", "icloud", "アップル"],
    domains: ["apple.com", "icloud.com", "me.com", "mac.com"],
  },
  {
    label: "Google",
    names: ["google", "gmail", "youtube", "グーグル"],
    domains: [
      "google.com",
      "youtube.com",
      "gmail.com",
      "googlemail.com",
      "google.co.jp",
    ],
  },
  {
    label: "Microsoft",
    names: [
      "microsoft",
      "outlook",
      "office 365",
      "microsoft 365",
      "マイクロソフト",
    ],
    domains: [
      "microsoft.com",
      "outlook.com",
      "office.com",
      "live.com",
      "hotmail.com",
      "microsoftonline.com",
      "office365.com",
      "microsoft365.com",
    ],
  },
  {
    label: "PayPal",
    names: ["paypal", "ペイパル"],
    domains: ["paypal.com", "paypal.jp", "paypal.co.jp"],
  },
  {
    label: "楽天",
    names: ["rakuten", "楽天"],
    domains: [
      "rakuten.co.jp",
      "rakuten.com",
      "rakuten.ne.jp",
      "rakuten-card.co.jp",
      "rakuten-bank.co.jp",
      "rakuten-sec.co.jp",
      "rakuten-mobile.co.jp",
      "rakuten.jp",
    ],
  },
  {
    label: "三井住友",
    names: ["三井住友", "smbc", "vpass"],
    domains: [
      "smbc.co.jp",
      "smbc-card.com",
      "vpass.ne.jp",
      "smbc-gp.co.jp",
      "smbcnikko.co.jp",
      "smbc-olive.jp",
    ],
  },
  {
    label: "三菱UFJ",
    names: ["三菱ufj", "mufg"],
    domains: [
      "mufg.jp",
      "bk.mufg.jp",
      "cr.mufg.jp",
      "mufgcard.com",
      "sc.mufg.jp",
    ],
  },
  {
    label: "みずほ",
    names: ["みずほ", "mizuho"],
    domains: ["mizuhobank.co.jp", "mizuho-fg.co.jp", "mizuho-sc.com"],
  },
  {
    label: "日本郵便",
    names: ["日本郵便", "ゆうちょ", "japan post", "郵便局"],
    domains: ["japanpost.jp", "jp-bank.japanpost.jp", "post.japanpost.jp"],
  },
  {
    label: "ヤマト運輸",
    names: ["ヤマト運輸", "クロネコ", "kuroneko"],
    domains: ["kuronekoyamato.co.jp", "yamato-hd.co.jp"],
  },
  {
    label: "佐川急便",
    names: ["佐川急便", "sagawa"],
    domains: ["sagawa-exp.co.jp"],
  },
  {
    label: "NTT ドコモ",
    names: ["docomo", "ドコモ"],
    domains: [
      "docomo.ne.jp",
      "nttdocomo.co.jp",
      "docomo.co.jp",
      "dcard.docomo.ne.jp",
      "smt.docomo.ne.jp",
    ],
  },
  {
    label: "KDDI",
    names: ["kddi"],
    domains: ["kddi.com", "au.com", "ezweb.ne.jp"],
  },
  {
    label: "ソフトバンク",
    names: ["softbank", "ソフトバンク"],
    domains: [
      "softbank.jp",
      "softbank.co.jp",
      "softbank.ne.jp",
      "mb.softbank.jp",
      "ymobile.jp",
    ],
  },
  {
    label: "Netflix",
    names: ["netflix", "ネットフリックス"],
    domains: ["netflix.com"],
  },
  {
    label: "メルカリ",
    names: ["mercari", "メルカリ"],
    domains: ["mercari.com", "mercari.jp"],
  },
  {
    label: "JCB",
    names: ["jcb"],
    domains: ["jcb.co.jp", "jcb.jp", "qa.jcb.co.jp"],
  },
  {
    label: "イオン",
    names: ["aeon", "イオンカード", "イオン銀行"],
    domains: ["aeon.co.jp", "aeon.com", "aeonbank.co.jp"],
  },
  {
    label: "Yahoo! JAPAN",
    names: ["yahoo", "ヤフー"],
    domains: ["yahoo.co.jp", "yahoo.com", "mail.yahoo.co.jp", "lycorp.co.jp"],
  },
  {
    label: "PayPay",
    names: ["paypay", "ペイペイ"],
    domains: ["paypay.ne.jp", "paypay-card.co.jp", "paypay-bank.co.jp"],
  },
  {
    label: "Facebook",
    names: ["facebook", "instagram", "フェイスブック", "インスタグラム"],
    domains: [
      "facebookmail.com",
      "facebook.com",
      "meta.com",
      "instagram.com",
      "mail.instagram.com",
    ],
  },
  { label: "GitHub", names: ["github"], domains: ["github.com"] },
  {
    label: "国税庁",
    names: ["国税庁", "e-tax"],
    domains: ["nta.go.jp", "e-tax.nta.go.jp"],
  },
  {
    label: "ETC",
    names: ["etc利用照会", "etcマイレージ"],
    domains: ["etc-meisai.jp", "smile-etc.jp"],
  },
];

/**
 * displayNameMismatch が返した有名な会社やサービスの名前 (label) について、その公式のドメインを返す。
 * 会社やサービスの名前でなければ (表示名の中のアドレスやドメインなら) null。画面の説明に使う。
 */
export function brandOfficialDomains(
  label: string | null | undefined,
): string[] | null {
  if (!label) return null;
  return BRANDS.find((brand) => brand.label === label)?.domains ?? null;
}
