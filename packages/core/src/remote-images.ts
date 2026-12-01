/**
 * メール本文の外部の画像 (差出人のサーバーなどから読み込む画像) の扱い。
 *
 * 設定は 3 つ:
 * - auto (標準): 迷惑メールのフォルダのメールは表示しない。それ以外は表示するが、開封を知らせる
 *   追跡用の画像 (フィルタリングリストに当たる URL、メール配信サービスの開封確認の URL、
 *   1x1 や非表示の画像) は外す。
 * - all: すべて表示する (追跡用の画像も外さない)。
 * - confirm: メールごとに確認する。表示を許した差出人 (アドレス単位・ドメイン単位) のメールは、
 *   確認なしで表示する。表示するときは auto と同じく追跡用の画像を外す。
 *
 * 判定は 3 か所に分かれる:
 * - フィルタリングリスト (EasyPrivacy) との照合はサーバー (API) が行い、メールの詳細に
 *   imageCheck として付ける (リストは worker が定期的に取得する。アプリには同梱しない)。
 * - メール配信サービスの開封確認の URL (isKnownTrackerUrl) は、ここに持つ。
 * - 1x1 や非表示の画像の判定は、画面側が本文の HTML を読んで行う。
 */

/** 外部の画像の設定 (端末ごと)。 */
export type RemoteImageMode = "auto" | "all" | "confirm";

export const REMOTE_IMAGE_MODES = ["auto", "all", "confirm"] as const;

/** API がメールの詳細 (bodyHtml があるとき) に付ける、フィルタリングリストとの照合の結果。 */
export type ImageCheck = {
  /**
   * 照合に使ったリストの取得日時 (ISO 8601)。サーバーがまだリストを取得できていなければ null
   * (このとき blocked は空で、画面側は残りの判定だけを使う)。
   */
  listAt: string | null;
  /** リストに当たった画像の URL (normalizeImageUrl を通した形)。 */
  blocked: string[];
};

/** 画像を常に表示する差出人の決め方。 */
export type ImageSenderKind = "address" | "domain";

export const IMAGE_SENDER_KINDS = ["address", "domain"] as const;

/** 画像を常に表示する差出人 (利用者ごと、どの端末でも共通)。 */
export type ImageSender = {
  id: string;
  kind: ImageSenderKind;
  /** 小文字にしたアドレス (kind=address) か、ドメイン (kind=domain)。 */
  value: string;
  createdAt: string;
};

/** フィルタリングリストの状態 (設定画面に出す)。 */
export type ImageFilterListStatus = {
  url: string;
  /** リストの見出し (! Title:) から読んだ名前。読めなければ null。 */
  title: string | null;
  /** 最後に取得できた日時。まだ無ければ null。 */
  fetchedAt: string | null;
  /** 読み込んだ規則の数。まだ無ければ null。 */
  rules: number | null;
  /** 取得に失敗し続けているときの理由。 */
  lastError: string | null;
};

/** GET /v1/remote-images の応答。 */
export type RemoteImageSettings = {
  senders: ImageSender[];
  lists: ImageFilterListStatus[];
};

/** 標準で使うフィルタリングリスト (EasyPrivacy。GPLv3 / CC BY-SA 3.0、実行時に取得する)。 */
export const DEFAULT_IMAGE_FILTER_LISTS = [
  "https://easylist.to/easylist/easyprivacy.txt",
] as const;

/** 1 通のメールから照合する URL の上限。 */
export const IMAGE_URL_LIMIT = 500;

/**
 * 画像の URL を比べられる形にそろえる。https だけを扱う (本文の枠は https の画像しか通さない)。
 * `//host/path` は https として扱い、相対 URL・data:・cid:・http: は null。
 */
export function normalizeImageUrl(raw: string): string | null {
  // 属性の値に紛れた改行やタブは、ブラウザーも取り除いてから解釈する。
  const text = raw.replace(/[\t\n\r]/g, "").trim();
  if (!text || text.length > 8192) return null;
  const absolute = text.startsWith("//") ? `https:${text}` : text;
  if (!/^https:\/\//i.test(absolute)) return null;
  try {
    const url = new URL(absolute);
    if (url.protocol !== "https:" || !url.hostname) return null;
    return url.href;
  } catch {
    return null;
  }
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  quot: '"',
  apos: "'",
  lt: "<",
  gt: ">",
};

/** 属性の値に使われる文字参照を戻す (URL に出てくるものだけ)。 */
function decodeEntities(value: string): string {
  return value.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(amp|quot|apos|lt|gt));?/gi,
    (whole, decimal, hex, name) => {
      if (name) return ENTITIES[name.toLowerCase()] ?? whole;
      const code = Number.parseInt(decimal ?? hex, decimal ? 10 : 16);
      if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return whole;
      return String.fromCodePoint(code);
    },
  );
}

/** srcset の値から URL を取り出す。 */
export function srcsetUrls(value: string): string[] {
  return value
    .split(/,(?=\s)|,(?=https?:|\/\/)/i)
    .map((part) => part.trim().split(/\s+/)[0] ?? "")
    .filter(Boolean);
}

/** CSS の文字列から url(...) の中身を取り出す。 */
export function cssUrls(css: string): string[] {
  const urls: string[] = [];
  for (const match of css.matchAll(
    /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s]*))\s*\)/gi,
  )) {
    const url = match[1] ?? match[2] ?? match[3] ?? "";
    if (url) urls.push(url);
  }
  return urls;
}

/**
 * 本文の HTML から、外部の画像として読み込まれうる URL を取り出す (normalizeImageUrl 済み、重複なし)。
 * サーバーには HTML を解釈する部品が無いので正規表現で拾う。拾い漏らしてもリストに当たらない
 * だけで、表示は変わらない (画面側は自分で HTML を読んで、同じ URL かどうかを比べる)。
 */
export function extractImageUrls(
  html: string,
  limit = IMAGE_URL_LIMIT,
): string[] {
  const found = new Set<string>();
  const add = (raw: string) => {
    if (found.size >= limit) return;
    const url = normalizeImageUrl(decodeEntities(raw));
    if (url) found.add(url);
  };
  for (const match of html.matchAll(
    /\s(src|srcset|background|poster|href|xlink:href)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
  )) {
    const name = (match[1] ?? "").toLowerCase();
    const value = match[2] ?? match[3] ?? match[4] ?? "";
    if (name === "srcset") {
      for (const url of srcsetUrls(decodeEntities(value))) add(url);
    } else if (name === "href" || name === "xlink:href") {
      // リンク (<a href>) は画像ではない。SVG の <image href> と区別できないので、
      // 画像らしい拡張子のものだけを拾う。
      if (/\.(?:gif|png|jpe?g|webp|svg|bmp|avif)(?:[?#]|$)/i.test(value)) {
        add(value);
      }
    } else {
      add(value);
    }
  }
  for (const url of cssUrls(decodeEntities(html))) add(url);
  return [...found];
}

type TrackerRule = {
  /** ホスト名がこれで終わる (省くとどのホストでも)。 */
  host?: string;
  /** パス (と問い合わせ) がこの形。 */
  path: RegExp;
};

/**
 * メール配信サービスの開封確認の URL。Web 向けのフィルタリングリストには載っていない
 * ことがあるので、よく使われるものをここに持つ (送り主の独自ドメインで配られるものは、
 * パスの形で見分ける)。すべてを網羅するものではない。
 */
const TRACKER_RULES: readonly TrackerRule[] = [
  // SendGrid
  { path: /^\/wf\/open\?/i },
  // Mailchimp / Mandrill
  { host: "list-manage.com", path: /^\/track\/open\.php/i },
  { host: "mandrillapp.com", path: /^\/track\/open\.php/i },
  // Amazon SES
  { host: "awstrack.me", path: /^\/I0\//i },
  // Mailgun (独自ドメインで配られる)
  { path: /^\/o\/eJ[\w-]{20,}/ },
  // Salesforce Marketing Cloud (ExactTarget)
  { path: /^\/open\.aspx\?/i },
  // HubSpot
  { path: /^\/e[23]t\/(?:o|Cto|Bto)\//i },
  // Brevo (Sendinblue)
  { path: /^\/tr\/op\//i },
  // Mailjet
  { host: "mjt.lu", path: /^\/oo\//i },
  // Postmark
  { host: "pstmrk.it", path: /^\/open\//i },
  // Campaign Monitor
  { path: /^\/t\/[\w-]+\/o\.gif/i },
  // Constant Contact
  { host: "constantcontact.com", path: /^\/on\.jsp/i },
  // 個人向けの開封確認サービス
  { host: "mailtrack.io", path: /^\/(?:trace|mailtrack)\//i },
  { host: "yesware.com", path: /^\/t\//i },
  { host: "mixmax.com", path: /^\/api\/track\//i },
  { host: "mailfoogae.appspot.com", path: /^\// },
  { host: "getnotify.com", path: /^\// },
  // Google アナリティクス (メールに埋め込む計測)
  {
    host: "google-analytics.com",
    path: /^\/(?:collect|__utm\.gif|[gj]\/collect)/i,
  },
  // 形で分かるもの
  { path: /^\/(?:track(?:ing)?|trk)\/open(?:[/?.]|$)/i },
  { path: /\/open(?:_?track(?:ing)?)?\.(?:gif|png)(?:\?|$)/i },
];

/** メール配信サービスなどの、開封確認に使われる URL か。url は normalizeImageUrl を通したもの。 */
export function isKnownTrackerUrl(url: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const path = parsed.pathname + parsed.search;
  return TRACKER_RULES.some(
    (rule) =>
      (rule.host === undefined ||
        host === rule.host ||
        host.endsWith(`.${rule.host}`)) &&
      rule.path.test(path),
  );
}

/** アドレスのドメイン (小文字)。アドレスの形でなければ null。 */
export function imageSenderDomain(address: string): string | null {
  const text = address.trim().toLowerCase();
  const at = text.lastIndexOf("@");
  if (at <= 0 || at === text.length - 1) return null;
  const domain = text.slice(at + 1);
  return /^[a-z0-9.-]+$/.test(domain) && domain.includes(".") ? domain : null;
}

/**
 * だれでもアドレスを作れるドメイン。ドメイン単位で許すと、知らない人のメールの画像まで
 * 表示することになるので、これらはアドレス単位だけにする。
 */
const SHARED_MAIL_DOMAINS: ReadonlySet<string> = new Set([
  "gmail.com",
  "googlemail.com",
  "outlook.com",
  "outlook.jp",
  "hotmail.com",
  "hotmail.co.jp",
  "live.com",
  "live.jp",
  "msn.com",
  "yahoo.com",
  "yahoo.co.jp",
  "ymail.com",
  "ymail.ne.jp",
  "icloud.com",
  "me.com",
  "mac.com",
  "aol.com",
  "proton.me",
  "protonmail.com",
  "pm.me",
  "gmx.com",
  "gmx.net",
  "mail.com",
  "zoho.com",
  "yandex.com",
  "yandex.ru",
  "qq.com",
  "163.com",
  "126.com",
  "naver.com",
  "docomo.ne.jp",
  "ezweb.ne.jp",
  "au.com",
  "softbank.ne.jp",
  "i.softbank.jp",
  "ymobile.ne.jp",
  "rakuten.jp",
  "nifty.com",
  "biglobe.ne.jp",
  "ocn.ne.jp",
  "so-net.ne.jp",
  "plala.or.jp",
]);

/** だれでもアドレスを作れるドメイン (フリーメールや携帯・プロバイダーのメール) か。 */
export function isSharedMailDomain(domain: string): boolean {
  return SHARED_MAIL_DOMAINS.has(domain.trim().toLowerCase());
}

/** 差出人のアドレスが、画像を常に表示する差出人に当たるか。 */
export function imageSenderMatches(
  senders: readonly Pick<ImageSender, "kind" | "value">[],
  address: string | null | undefined,
): boolean {
  if (!address) return false;
  const lower = address.trim().toLowerCase();
  const domain = imageSenderDomain(lower);
  return senders.some((sender) =>
    sender.kind === "address"
      ? sender.value === lower
      : domain !== null && sender.value === domain,
  );
}

/** 保存する値をそろえる。形が合わなければ null。 */
export function cleanImageSender(
  kind: ImageSenderKind,
  value: string,
): string | null {
  const text = value.trim().toLowerCase();
  if (text.length > 320) return null;
  if (kind === "address") return imageSenderDomain(text) ? text : null;
  if (!/^[a-z0-9.-]+$/.test(text) || !text.includes(".")) return null;
  return isSharedMailDomain(text) ? null : text;
}
