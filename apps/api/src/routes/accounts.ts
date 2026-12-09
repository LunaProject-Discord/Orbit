import { zValidator } from "@hono/zod-validator";
import {
  accountPhotoFromUpload,
  CHANNEL_ACCOUNTS,
  CHANNEL_CHANGES,
  CHANNEL_OUTBOX,
  type ChangeNotification,
  createGoogleAuthorizeUrl,
  createMicrosoftAuthorizeUrl,
  decryptCredentials,
  EVENT_OUTBOX_KINDS,
  encryptCredentials,
  exchangeGoogleCode,
  exchangeMicrosoftCode,
  fetchGoogleEmail,
  fetchMicrosoftProfile,
  GoogleOAuthError,
  hasGmailScope,
  hasGoogleCalendarScope,
  hasGoogleProfileScope,
  hasMicrosoftCalendarScope,
  hasMicrosoftMailScope,
  hasMicrosoftSharedScope,
  ICLOUD_CALDAV_URL,
  IMIP_OUTBOX_KIND,
  MAIL_PROVIDER_PRESETS,
  MAX_ACCOUNT_PHOTO_BYTES,
  MICROSOFT_SHARED_SYNC_SCOPES,
  MicrosoftOAuthError,
  openGoogleState,
  openMicrosoftState,
  providerOfImapHost,
  refreshMicrosoftToken,
  resolvesToPrivateAddress,
  type SharedSentTo,
} from "@orbit/core";
import {
  type AccountPhotoSource,
  accountPhotos,
  accounts,
  changes,
  mailboxes,
  messages,
  outbox,
  popMessages,
  refreshAccountPhoto,
  removeUploadedAccountPhoto,
  saveAccountPhoto,
} from "@orbit/db";
import {
  and,
  asc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  sql,
} from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";
import { accountIcon } from "../lib/account-icon.js";
import {
  type DiscoveryDeps,
  defaultDiscoveryDeps,
  discoverMailSettings,
  domainOfEmail,
  isPresetDomain,
} from "../lib/autoconfig.js";
import {
  type CaldavDiscoveryDeps,
  defaultCaldavDiscoveryDeps,
  discoverCaldav,
} from "../lib/caldav-discovery.js";
import {
  verifyCaldav as defaultVerifyCaldav,
  normalizeCaldavUrl,
} from "../lib/caldav-verify.js";
import { isDistinct, recordChanges } from "../lib/changes.js";
import { verifyImap as defaultVerifyImap } from "../lib/imap-verify.js";
import { verifyPop3 as defaultVerifyPop3 } from "../lib/pop3-verify.js";
import { verifySmtp as defaultVerifySmtp } from "../lib/smtp-verify.js";

const server = z.object({
  host: z.string().trim().min(1).max(253),
  port: z.number().int().min(1).max(65535),
  secure: z.boolean(),
});

/** 受信の方式。imap なら IMAP、pop3 なら POP3 で受け取る (どちらも送信は SMTP)。 */
const incomingProtocol = z.enum(["imap", "pop3"]);

/** POP3 で受け取るときの、サーバーに残すかどうかの設定。 */
const popOptions = z.object({
  /** 受け取ったメールをサーバーに残す。false なら取り込んだあとサーバーから消す。 */
  leaveOnServer: z.boolean(),
  /** サーバーに残したメールを、この日数が過ぎたら消す。null なら消さない。 */
  deleteAfterDays: z.number().int().min(1).max(3650).nullable(),
});

const createAccountBody = z.object({
  email: z.email().max(320),
  displayName: z.string().trim().max(200).optional(),
  provider: z
    .enum(["gmail", "microsoft", "icloud", "generic"])
    .default("generic"),
  /**
   * 接続先。provider が gmail か icloud なら省略でき、そのサービスの決まった値を使う。
   * ユーザー名を省略するとメールアドレスを使う。
   * imap は受信の接続先で、incomingProtocol が pop3 なら POP3 サーバーを入れる。
   */
  incomingProtocol: incomingProtocol.default("imap"),
  imap: server.optional(),
  /** POP3 のときの、サーバーに残すかどうか。省略するとサーバーに残し、消さない。 */
  pop: popOptions.optional(),
  /** 送信の接続先。null なら受信専用のアカウントにする (送信サーバーを使わない)。 */
  smtp: server.nullable().optional(),
  username: z.string().min(1).max(320).optional(),
  password: z.string().min(1).max(1024),
  /**
   * 安全な再ネゴシエーションに対応していない古いサーバーへの接続を許す。
   * 接続先を手で設定したときだけ効く (Gmail と iCloud では使わない)。
   */
  allowLegacyTls: z.boolean().optional(),
  /**
   * カレンダーも使う。iCloud でだけ効き、省くと使う (同じアプリ用パスワードで iCloud カレンダーに
   * 入れればオンにする)。false ならメールだけで追加する。
   */
  calendar: z.boolean().optional(),
  /**
   * 一般のメールサーバーで見つかった CalDAV の起点 (discover の caldav.url)。同じユーザー名と
   * パスワードで入れれば、同じアカウントでカレンダーもオンにする (calendar が false なら使わない)。
   */
  caldavUrl: z.string().trim().min(1).max(2000).optional(),
});

const microsoftAuthorizeBody = z.object({
  /** 再ログインするアカウントの ID。ログイン画面にそのメールアドレスを入れておく。 */
  accountId: z.uuid().optional(),
  /** スマホアプリから始めるログイン。戻ってきた Web のページが、アプリへ引き渡す。 */
  app: z.boolean().optional(),
  /** 新しく追加するアカウントのメールアドレス。ログイン画面に入れておく。 */
  email: z.email().max(320).optional(),
  /**
   * カレンダーの権限も求める。省くと、再ログインではアカウントの calendarEnabled に従い
   * (使っている権限を失わないように)、新しく追加するときは求めない。
   */
  calendar: z.boolean().optional(),
  /**
   * メールの権限を求める。省くと、再ログインではアカウントの mailEnabled に従い、新しく追加する
   * ときは求める。false で追加すると、カレンダーだけのアカウントになる (calendar: true が要る)。
   */
  mail: z.boolean().optional(),
  /**
   * 共有メールボックスの権限も求める (Microsoft だけ)。省くと、再ログインでは共有メールボックスを
   * 足しているアカウントだけ求める (使っている権限を失わないように)。
   */
  shared: z.boolean().optional(),
  /**
   * ログインが済んだら足す共有メールボックス (Microsoft だけ)。再ログインなら accountId の
   * アカウントの下に、新しく追加するならそのアカウントの下に足す。
   */
  sharedMailbox: z
    .object({
      email: z.email().max(320),
      sentTo: z.enum(["shared", "parent"]),
      displayName: z.string().trim().max(200).optional(),
    })
    .optional(),
});

/**
 * アプリから始めたログインの state に付ける目印。ログイン後に戻る先は Web 版の URL なので、
 * 戻ってきたページがこの目印を見て、アプリ専用の URL でアプリへ引き渡す。
 * 目印は state の検証には関わらない (complete で外してから確かめる)。
 */
const APP_STATE_PREFIX = "app~";

function markAppState(url: string, app: boolean | undefined): string {
  if (!app) return url;
  const parsed = new URL(url);
  const state = parsed.searchParams.get("state");
  if (state) parsed.searchParams.set("state", `${APP_STATE_PREFIX}${state}`);
  return parsed.toString();
}

function unmarkAppState(state: string): string {
  return state.startsWith(APP_STATE_PREFIX)
    ? state.slice(APP_STATE_PREFIX.length)
    : state;
}

const oauthAuthorizeBody = microsoftAuthorizeBody;

const microsoftCompleteBody = z.object({
  code: z.string().min(1).max(8192),
  state: z.string().min(1).max(4096),
  /** 追加画面で入力した名前。新しく追加したときだけ使う (再ログインでは変えない)。 */
  displayName: z.string().trim().max(200).optional(),
});

const idParam = z.object({ id: z.uuid() });

const discoverBody = z.object({ email: z.email().max(320) });

/**
 * 追加済みアカウントの接続先を変える。password を省くと、保存済みのパスワードを使う。
 * incomingProtocol を省くと、いまの受信の方式のまま。変えると、取り込み済みのメールを
 * いったん消して、新しい方式で取り込み直す。
 */
const serverSettingsBody = z.object({
  incomingProtocol: incomingProtocol.optional(),
  imap: server,
  pop: popOptions.optional(),
  /** 送信の接続先。null なら受信専用にする。 */
  smtp: server.nullable(),
  username: z.string().min(1).max(320),
  password: z.string().min(1).max(1024).optional(),
  allowLegacyTls: z.boolean().optional(),
});

/** 接続の確認の結果。受信と送信を別々に返し、どちらが悪いかを画面で示せるようにする。 */
type ServerCheck =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "auth_failed"
        | "connection_failed"
        | "legacy_tls_required"
        | "host_not_found"
        | "host_not_allowed";
      detail?: string;
    };

/**
 * 保存済みのパスワードを、保存したときとは別の送り先へ送ることになる変更か。
 * ホストが変わる場合と、暗号化 (TLS) ありからなしへ変わる場合が当たる。
 */
export function sendsPasswordElsewhere(
  saved: {
    imapHost: string | null;
    imapSecure: boolean;
    smtpHost: string | null;
    smtpSecure: boolean;
  },
  next: {
    imap: { host: string; secure: boolean };
    smtp: { host: string; secure: boolean } | null;
  },
): boolean {
  const same = (a: string | null, b: string) =>
    a !== null && a.trim().toLowerCase() === b.trim().toLowerCase();
  if (!same(saved.imapHost, next.imap.host)) return true;
  if (saved.imapSecure && !next.imap.secure) return true;
  if (next.smtp) {
    // 送信サーバーを新しく足すときは、受信と同じホストなら入れ直しを求めない。
    const known = same(saved.smtpHost, next.smtp.host);
    if (
      !known &&
      !(saved.smtpHost === null && same(saved.imapHost, next.smtp.host))
    )
      return true;
    if (known && saved.smtpSecure && !next.smtp.secure) return true;
  }
  return false;
}

/** 要求の本文を、上限を超えたら打ち切って読む。 */
async function readLimitedBody(
  request: Request,
  limit: number,
): Promise<Buffer | "too_large"> {
  if (!request.body) return Buffer.alloc(0);
  const reader = request.body.getReader();
  const chunks: Buffer[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => {});
      return "too_large";
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** アカウントに付けられる色。"#rrggbb" (小文字) の色そのもの。 */
const ACCOUNT_COLOR = /^#[0-9a-f]{6}$/;

const updateAccountBody = z
  .object({
    /** 署名 (書式付き)。null か空なら署名なしにする。 */
    signatureHtml: z.string().max(50_000).nullable().optional(),
    /** 画面に出す名前。null か空ならメールアドレスを出す。 */
    displayName: z.string().max(200).nullable().optional(),
    /** 画面でアカウントを見分ける色。null なら並び順から決める。 */
    color: z.string().regex(ACCOUNT_COLOR).nullable().optional(),
    /** 画面でアカウントに付けるアイコン。null なら色の点 (photoIcon なら写真) を出す。 */
    icon: accountIcon.nullable().optional(),
    /** アイコンを選んでいないとき、プロフィール写真を出す。false なら写真があっても色の点。 */
    photoIcon: z.boolean().optional(),
    /** 古い TLS のサーバーへの接続を許す。IMAP / SMTP のアカウントでだけ変えられる。 */
    allowLegacyTls: z.boolean().optional(),
    /**
     * 受信トレイ以外のフォルダの変化をすぐ受け取るために足す IMAP 接続の本数の上限。
     * null なら自動。IMAP / SMTP のアカウントでだけ変えられる。
     */
    pushConnections: z.number().int().min(0).max(8).nullable().optional(),
    /** このアカウントに届いた新着メールを通知する。 */
    notifyNewMail: z.boolean().optional(),
    /** POP3: 受け取ったメールをサーバーに残す。POP3 のアカウントでだけ変えられる。 */
    popLeaveOnServer: z.boolean().optional(),
    /** POP3: サーバーに残したメールを消すまでの日数。null なら消さない。 */
    popDeleteAfterDays: z.number().int().min(1).max(3650).nullable().optional(),
    /** このアカウントから書くメールの形式。null なら利用者の既定に従う。 */
    composeFormat: z.enum(["html", "text"]).nullable().optional(),
    /** このアカウントでメールを使う。 */
    mailEnabled: z.boolean().optional(),
    /**
     * このアカウントでカレンダーを使う。Gmail と Microsoft Graph でカレンダーの権限が無ければ
     * 409 consent_required (authorize に calendar: true を付けてログインし直してもらう)。
     */
    calendarEnabled: z.boolean().optional(),
    /** 共有メールボックスから送ったメールの控えを残す場所。共有メールボックスでだけ変えられる。 */
    sharedSentTo: z.enum(["shared", "parent"]).optional(),
  })
  .refine((body) => Object.values(body).some((value) => value !== undefined));

const sharedMailboxBody = z.object({
  email: z.email().max(320),
  /** 送ったメールの控えを残す場所。省くと共有メールボックスの送信済み。 */
  sentTo: z.enum(["shared", "parent"]).optional(),
  displayName: z.string().trim().max(200).optional(),
});

const orderBody = z.object({
  /** 上から順に並べたいアカウントの ID。 */
  accountIds: z.array(z.uuid()).min(1).max(200).refine(isDistinct),
});

/** クライアントへ返す形。認証情報は暗号文であっても返さない。 */
const publicColumns = {
  id: accounts.id,
  email: accounts.email,
  displayName: accounts.displayName,
  provider: accounts.provider,
  authType: accounts.authType,
  protocol: accounts.protocol,
  imapHost: accounts.imapHost,
  imapPort: accounts.imapPort,
  imapSecure: accounts.imapSecure,
  smtpHost: accounts.smtpHost,
  smtpPort: accounts.smtpPort,
  smtpSecure: accounts.smtpSecure,
  allowLegacyTls: accounts.allowLegacyTls,
  pushConnections: accounts.pushConnections,
  notifyNewMail: accounts.notifyNewMail,
  popLeaveOnServer: accounts.popLeaveOnServer,
  popDeleteAfterDays: accounts.popDeleteAfterDays,
  username: accounts.username,
  status: accounts.status,
  lastError: accounts.lastError,
  signatureHtml: accounts.signatureHtml,
  sortOrder: accounts.sortOrder,
  color: accounts.color,
  icon: accounts.icon,
  photoIcon: accounts.photoIcon,
  photoHash: accounts.photoHash,
  photoSource: accounts.photoSource,
  composeFormat: accounts.composeFormat,
  mailEnabled: accounts.mailEnabled,
  calendarEnabled: accounts.calendarEnabled,
  calendarError: accounts.calendarError,
  sharedParentId: accounts.sharedParentId,
  sharedSentTo: accounts.sharedSentTo,
  createdAt: accounts.createdAt,
};

/**
 * 読み出す列。publicColumns に、calendarConsent と hasCalendarSource を導くための列を足したもの。
 * calendar-accounts-caldav.ts でも使う。
 */
export const accountColumns = {
  ...publicColumns,
  oauthScopes: accounts.oauthScopes,
  caldavUrl: accounts.caldavUrl,
};
type AccountColumns = {
  [K in keyof typeof accountColumns]: (typeof accounts.$inferSelect)[K];
};

/**
 * カレンダーを使うための同意の状態。
 * - granted: OAuth でカレンダーの権限を許可済み。
 * - required: Gmail と Microsoft Graph で、カレンダーの権限が無い。ログインし直して許可してもらう
 *   (Gmail のアプリ パスワードのアカウントは、Google でのログインへの切り替えが要る)。
 * - not_applicable: 同意の仕組みが無いアカウント (CalDAV のパスワードなど)。
 */
export type CalendarConsent = "granted" | "required" | "not_applicable";

export function calendarConsentOf(
  row: Pick<
    typeof accounts.$inferSelect,
    "provider" | "authType" | "protocol" | "oauthScopes"
  > &
    Partial<Pick<typeof accounts.$inferSelect, "sharedParentId">>,
): CalendarConsent {
  // 共有メールボックスはメールだけ (カレンダーは扱わない)。
  if (row.sharedParentId) return "not_applicable";
  if (row.protocol === "graph") {
    return row.oauthScopes && hasMicrosoftCalendarScope(row.oauthScopes)
      ? "granted"
      : "required";
  }
  if (row.provider === "gmail") {
    return row.authType === "oauth2" &&
      row.oauthScopes &&
      hasGoogleCalendarScope(row.oauthScopes)
      ? "granted"
      : "required";
  }
  return "not_applicable";
}

/**
 * クライアントへ返す形にする。許可されたスコープと CalDAV の URL そのものは返さない。
 * hasCalendarSource: CalDAV の起点 (caldavUrl) があるか。カレンダーだけのアカウントを見分けるのに使う。
 */
export function publicAccount({
  oauthScopes,
  caldavUrl,
  ...row
}: AccountColumns) {
  return {
    ...row,
    hasCalendarSource: caldavUrl !== null,
    calendarConsent: calendarConsentOf({ ...row, oauthScopes }),
    mailConsent: mailConsentOf({ ...row, oauthScopes }),
    photoConsent: photoConsentOf({ ...row, oauthScopes }),
  };
}

/**
 * プロフィール写真を取るための同意の状態 (calendarConsentOf と同じ形)。
 * - granted: Microsoft (User.Read で取れる)、または Google で profile の権限を許可済み。
 * - required: Google でログインしたが profile の権限が無い (写真を使う前に追加したアカウント)。
 *   ログインし直すと取れる。
 * - not_applicable: 写真の取得元が無いアカウント (パスワードでつなぐものなど)。
 */
export function photoConsentOf(
  row: Pick<
    typeof accounts.$inferSelect,
    "provider" | "authType" | "protocol" | "oauthScopes"
  > &
    Partial<Pick<typeof accounts.$inferSelect, "sharedParentId">>,
): CalendarConsent {
  // 共有メールボックスの写真は、ログインした本人の権限では取れない。
  if (row.sharedParentId) return "not_applicable";
  if (row.protocol === "graph") return "granted";
  if (row.provider === "gmail" && row.authType === "oauth2") {
    return row.oauthScopes && hasGoogleProfileScope(row.oauthScopes)
      ? "granted"
      : "required";
  }
  return "not_applicable";
}

/**
 * メールを使うための同意の状態 (calendarConsentOf と同じ形)。
 * - granted: Google / Microsoft でログインし、メールの権限を許可済み。
 * - required: Google / Microsoft でログインしたが、メールの権限が無い (カレンダーだけで追加した)。
 * - not_applicable: パスワードでつなぐアカウントなど、同意の仕組みが無いもの。
 */
export function mailConsentOf(
  row: Pick<
    typeof accounts.$inferSelect,
    "provider" | "authType" | "protocol" | "oauthScopes"
  > &
    Partial<Pick<typeof accounts.$inferSelect, "sharedParentId">>,
): CalendarConsent {
  // 共有メールボックスは、足したときに親の権限を確かめている。
  if (row.sharedParentId) return "granted";
  if (row.protocol === "graph") {
    // 古いアカウントは scope を保存していない。メールの権限で追加していたので許可済みとみなす。
    return !row.oauthScopes || hasMicrosoftMailScope(row.oauthScopes)
      ? "granted"
      : "required";
  }
  if (row.provider === "gmail" && row.authType === "oauth2") {
    return !row.oauthScopes || hasGmailScope(row.oauthScopes)
      ? "granted"
      : "required";
  }
  return "not_applicable";
}

/**
 * OAuth のログイン (追加と再ログイン) の後のカレンダーの設定。
 * - カレンダーの権限を求めて許可された: オンにする。
 * - 権限が無い: オフにする (再ログインで外された場合に、オンのまま残さない)。
 * - 求めずに許可された (以前の許可が残っている): 今の設定のまま。
 */
function calendarSettingsAfterLogin(
  requested: boolean,
  granted: boolean,
): { calendarEnabled?: boolean } {
  if (!granted) return { calendarEnabled: false };
  return requested ? { calendarEnabled: true } : {};
}

/** OAuth のログインの後のメールの設定。決め方は calendarSettingsAfterLogin と同じ。 */
function mailSettingsAfterLogin(
  requested: boolean,
  granted: boolean,
): { mailEnabled?: boolean } {
  if (!granted) return { mailEnabled: false };
  return requested ? { mailEnabled: true } : {};
}

type Tx = Parameters<Parameters<RouteDeps["db"]["transaction"]>[0]>[0];

/**
 * アカウントの取り込み済みのフォルダとメールを消す (受信の方式を変えたとき)。
 * まだ反映していない既読や移動などの操作も、古い方式のものなので捨てる (送信待ちのメールは残す)。
 * 消したものは変更履歴に載せ、端末からも消えるようにする。
 */
async function resetMailData(tx: Tx, userId: string, accountId: string) {
  // 予定の書き戻し (event_*) はメールのデータではないので残す。送信待ちの招待メール
  // (imip_send) も、ふつうのメールと同じく受信の方式と関係が無いので残す。
  await tx
    .delete(outbox)
    .where(
      and(
        eq(outbox.accountId, accountId),
        notInArray(outbox.kind, [
          "send",
          IMIP_OUTBOX_KIND,
          ...EVENT_OUTBOX_KINDS,
        ]),
      ),
    );
  await tx.delete(popMessages).where(eq(popMessages.accountId, accountId));
  const removedMessages = await tx
    .delete(messages)
    .where(eq(messages.accountId, accountId))
    .returning({ id: messages.id });
  const removedMailboxes = await tx
    .delete(mailboxes)
    .where(eq(mailboxes.accountId, accountId))
    .returning({ id: mailboxes.id });
  const entries = [
    ...removedMessages.map((row) => ({
      entity: "message" as const,
      entityId: row.id,
    })),
    ...removedMailboxes.map((row) => ({
      entity: "mailbox" as const,
      entityId: row.id,
    })),
  ];
  for (let i = 0; i < entries.length; i += 1000) {
    await tx.insert(changes).values(
      entries.slice(i, i + 1000).map((entry) => ({
        userId,
        ...entry,
        op: "delete" as const,
      })),
    );
  }
}

/** テストで差し替えるもの。省けば実際のネットワークを使う。 */
export type AccountRouteOverrides = {
  discovery?: DiscoveryDeps;
  /** 一般のメールサーバーのドメインで、CalDAV を探す。 */
  caldavDiscovery?: CaldavDiscoveryDeps;
  verifyImap?: typeof defaultVerifyImap;
  verifyPop3?: typeof defaultVerifyPop3;
  verifySmtp?: typeof defaultVerifySmtp;
  /** iCloud のメールのアカウントを足すとき、同じパスワードで iCloud カレンダーに入れるかを確かめる。 */
  verifyCaldav?: (
    startUrl: string,
    username: string,
    password: string,
  ) => Promise<{ ok: boolean }>;
  /** OAuth のトークンの引き換えとプロフィールの取得。 */
  fetchImpl?: typeof fetch;
};

export function accountRoutes(
  {
    db,
    encryptionKey,
    allowPrivateMailHosts,
    microsoft,
    google,
  }: Pick<
    RouteDeps,
    "db" | "encryptionKey" | "allowPrivateMailHosts" | "microsoft" | "google"
  >,
  overrides: AccountRouteOverrides = {},
) {
  const app = new Hono<AppEnv>();
  const verifyImap = overrides.verifyImap ?? defaultVerifyImap;
  const verifyPop3 = overrides.verifyPop3 ?? defaultVerifyPop3;
  const fetchImpl = overrides.fetchImpl ?? fetch;

  /**
   * ログインし直した (または追加した) アカウントのプロフィール写真を、受け取ったばかりの
   * アクセストークンで取る。応答は待たせない (取れたら変更履歴で端末に知らせる)。
   * 写真が取れなくてもアカウントは使えるので、失敗は記録するだけ。
   */
  function fetchPhotoAfterLogin(
    account: { id: string },
    source: AccountPhotoSource,
  ) {
    void (async () => {
      const [row] = await db
        .select({ userId: accounts.userId })
        .from(accounts)
        .where(eq(accounts.id, account.id));
      if (!row) return;
      await refreshAccountPhoto(
        db,
        { id: account.id, userId: row.userId },
        source,
        fetchImpl,
      );
    })().catch((error) => {
      console.error("アカウントの写真を取得できませんでした。", error);
    });
  }

  /**
   * 共有メールボックスを、親の Microsoft アカウントの下に足す。親のトークンで共有メールボックスの
   * 受信トレイを読めるか確かめてから、別のアカウントとして保存する (同期は親のトークンで行う)。
   * accessToken を省くと、親のリフレッシュトークンで共有の権限付きのトークンを取る。
   */
  async function addSharedMailbox(
    parent: {
      id: string;
      userId: string;
      email: string;
      credentialsEncrypted: string;
    },
    input: { email: string; sentTo: SharedSentTo; displayName?: string },
    accessToken?: string,
  ): Promise<
    | { account: AccountColumns }
    | {
        error:
          | "consent_required"
          | "mailbox_inaccessible"
          | "account_exists"
          | "same_as_parent"
          | "connection_failed"
          | "microsoft_not_configured";
        detail?: string;
      }
  > {
    const email = input.email.trim();
    if (email.toLowerCase() === parent.email.toLowerCase()) {
      return { error: "same_as_parent" };
    }
    let token = accessToken;
    if (!token) {
      if (!microsoft) return { error: "microsoft_not_configured" };
      const credentials = decryptCredentials(
        parent.credentialsEncrypted,
        encryptionKey,
        parent.userId,
      );
      if (credentials.type !== "oauth2") return { error: "consent_required" };
      try {
        const tokens = await refreshMicrosoftToken(
          microsoft.config,
          credentials.refreshToken,
          fetchImpl,
          MICROSOFT_SHARED_SYNC_SCOPES,
        );
        if (tokens.scope && !hasMicrosoftSharedScope(tokens.scope)) {
          return { error: "consent_required" };
        }
        token = tokens.accessToken;
      } catch (error) {
        // 共有の権限に同意していない (invalid_grant / consent_required など) か、親のトークンが失効した。
        if (error instanceof MicrosoftOAuthError) {
          return { error: "consent_required", detail: error.message };
        }
        return {
          error: "connection_failed",
          detail: error instanceof Error ? error.message : "",
        };
      }
    }
    try {
      const response = await fetchImpl(
        `https://graph.microsoft.com/v1.0/users/${encodeURIComponent(email)}/mailFolders/inbox?$select=id`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(20_000),
        },
      );
      await response.body?.cancel().catch(() => {});
      if ([400, 401, 403, 404].includes(response.status)) {
        // アドレスの誤り、メールボックスの権限 (フル アクセス) が無いなど。
        return { error: "mailbox_inaccessible" };
      }
      if (!response.ok) {
        return {
          error: "connection_failed",
          detail: `HTTP ${response.status}`,
        };
      }
    } catch (error) {
      return {
        error: "connection_failed",
        detail: error instanceof Error ? error.message : "",
      };
    }
    const row = await db.transaction(async (tx) => {
      const [same] = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, parent.userId),
            sql`lower(${accounts.email}) = ${email.toLowerCase()}`,
          ),
        )
        .limit(1);
      if (same) return null;
      const [inserted] = await tx
        .insert(accounts)
        .values({
          userId: parent.userId,
          email,
          displayName: input.displayName?.trim() || null,
          provider: "microsoft",
          authType: "oauth2",
          protocol: "graph",
          username: email,
          // 同期では使わない (毎回、親の最新の認証情報を読む)。列が必須なので親の写しを入れておく。
          credentialsEncrypted: parent.credentialsEncrypted,
          sharedParentId: parent.id,
          sharedSentTo: input.sentTo,
          mailEnabled: true,
          calendarEnabled: false,
        })
        .onConflictDoNothing()
        .returning(accountColumns);
      if (!inserted) return null;
      await tx.insert(changes).values({
        userId: parent.userId,
        entity: "account",
        entityId: inserted.id,
        op: "upsert",
      });
      await tx.execute(
        sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${inserted.id})`,
      );
      return inserted;
    });
    if (!row) return { error: "account_exists" };
    return { account: row };
  }

  /** 受信のサーバー (IMAP または POP3) へ、実際にログインできるかを確かめる。 */
  function verifyIncoming(
    protocol: z.infer<typeof incomingProtocol>,
    settings: z.infer<typeof server> & {
      username: string;
      password: string;
      allowLegacyTls: boolean;
    },
  ) {
    return protocol === "pop3"
      ? verifyPop3({ ...settings, allowInsecure: allowPrivateMailHosts })
      : verifyImap(settings);
  }
  const verifySmtp = overrides.verifySmtp ?? defaultVerifySmtp;
  const verifyCaldav =
    overrides.verifyCaldav ??
    ((startUrl: string, username: string, password: string) =>
      defaultVerifyCaldav(startUrl, username, password, {
        allowPrivateHosts: allowPrivateMailHosts,
        // メールのアカウントの追加を長く待たせない。
        timeoutMs: 15_000,
      }));
  const discovery =
    overrides.discovery ?? defaultDiscoveryDeps(allowPrivateMailHosts);
  const caldavDiscovery =
    overrides.caldavDiscovery ??
    defaultCaldavDiscoveryDeps(allowPrivateMailHosts);

  /** 内部ネットワークを指すホストを断る。問題なければ null。 */
  async function checkHost(host: string): Promise<ServerCheck | null> {
    if (allowPrivateMailHosts) return null;
    const isPrivate = await resolvesToPrivateAddress(host).catch(() => null);
    if (isPrivate === null) return { ok: false, reason: "host_not_found" };
    if (isPrivate) return { ok: false, reason: "host_not_allowed" };
    return null;
  }

  /** 受信 (IMAP / POP3) と送信 (SMTP) に、実際にログインできるかを同時に確かめる。 */
  async function checkServers(settings: {
    incomingProtocol: z.infer<typeof incomingProtocol>;
    imap: z.infer<typeof server>;
    /** 受信専用なら null (送信は確かめない)。 */
    smtp: z.infer<typeof server> | null;
    username: string;
    password: string;
    allowLegacyTls: boolean;
  }): Promise<{ imap: ServerCheck; smtp: ServerCheck }> {
    const [imap, smtp] = await Promise.all([
      (async (): Promise<ServerCheck> =>
        (await checkHost(settings.imap.host)) ??
        (await verifyIncoming(settings.incomingProtocol, {
          ...settings.imap,
          username: settings.username,
          password: settings.password,
          allowLegacyTls: settings.allowLegacyTls,
        })))(),
      (async (): Promise<ServerCheck> => {
        const smtp = settings.smtp;
        if (!smtp) return { ok: true };
        return (
          (await checkHost(smtp.host)) ??
          (await verifySmtp({
            ...smtp,
            username: settings.username,
            password: settings.password,
            allowLegacyTls: settings.allowLegacyTls,
            allowInsecure: allowPrivateMailHosts,
          }))
        );
      })(),
    ]);
    return { imap, smtp };
  }

  /**
   * メールアドレスのドメインから、IMAP / SMTP の設定を探す。
   * 見つからなければ settings は null (画面で手入力してもらう)。
   */
  app.post("/discover", zValidator("json", discoverBody), async (c) => {
    const { email } = c.req.valid("json");
    const domain = domainOfEmail(email);
    // メールの設定と同時に、同じドメインの CalDAV も探す (論点 6、RFC 6764)。
    // Gmail / Microsoft / iCloud はそれぞれのカレンダーを使うので、結果は捨てる。
    const [settings, caldavUrl] = await Promise.all([
      discoverMailSettings(email, discovery),
      domain && !isPresetDomain(domain)
        ? Promise.race([
            discoverCaldav(domain, caldavDiscovery).catch(() => null),
            new Promise<null>((resolve) => setTimeout(resolve, 8_000, null)),
          ])
        : Promise.resolve(null),
    ]);
    const caldav =
      caldavUrl && (!settings || settings.provider === "generic")
        ? { url: caldavUrl, host: new URL(caldavUrl).hostname }
        : null;
    return c.json({ settings, caldav });
  });

  app.get("/", async (c) => {
    const rows = await db
      .select(accountColumns)
      .from(accounts)
      .where(eq(accounts.userId, c.var.user.id))
      // 並び替えたアカウントをその順に、まだ並び替えていないものは追加した順に後ろへ。
      .orderBy(asc(accounts.sortOrder), asc(accounts.createdAt));
    return c.json({ accounts: rows.map(publicAccount) });
  });

  /** サイドバーでのアカウントの並び順を保存する。ほかの端末にも同じ順で表示される。 */
  app.put("/order", zValidator("json", orderBody), async (c) => {
    const { accountIds } = c.req.valid("json");
    const user = c.var.user;
    const saved = await db.transaction(async (tx) => {
      const owned = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(eq(accounts.userId, user.id), inArray(accounts.id, accountIds)),
        );
      if (owned.length !== accountIds.length) return false;
      for (const [index, id] of accountIds.entries()) {
        await tx
          .update(accounts)
          .set({ sortOrder: index })
          .where(eq(accounts.id, id));
      }
      await recordChanges(tx, user.id, "account", accountIds);
      return true;
    });
    if (!saved) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.body(null, 204);
  });

  /**
   * iCloud のメールのアカウントを足すとき、同じ Apple ID (ユーザー名) でカレンダーだけ追加した
   * アカウントがあれば、そこにメールの設定を足して 1 つのアカウントにする。無ければ null。
   * ユーザー名が違うもの (Apple ID と iCloud のメールアドレスが別) はまとめない
   * (1 つのアカウントのユーザー名を CalDAV とメールで共用するため)。
   */
  async function mergeIntoIcloudCalendarAccount(
    userId: string,
    body: {
      email: string;
      displayName?: string;
      username: string;
      password: string;
      imap: { host: string; port: number; secure: boolean };
    },
    smtp: { host: string; port: number; secure: boolean } | null,
  ) {
    return db.transaction(async (tx) => {
      const [target] = await tx
        .select({ id: accounts.id, displayName: accounts.displayName })
        .from(accounts)
        .where(
          and(
            eq(accounts.userId, userId),
            eq(accounts.provider, "icloud"),
            isNull(accounts.imapHost),
            sql`lower(${accounts.username}) = ${body.username.toLowerCase()}`,
          ),
        )
        .for("update");
      if (!target) return null;
      const [row] = await tx
        .update(accounts)
        .set({
          email: body.email,
          ...(body.displayName ? { displayName: body.displayName } : {}),
          protocol: "imap",
          imapHost: body.imap.host,
          imapPort: body.imap.port,
          imapSecure: body.imap.secure,
          smtpHost: smtp?.host ?? null,
          smtpPort: smtp?.port ?? null,
          smtpSecure: smtp?.secure ?? false,
          allowLegacyTls: false,
          username: body.username,
          mailEnabled: true,
          credentialsEncrypted: encryptCredentials(
            { type: "password", password: body.password },
            encryptionKey,
            userId,
          ),
          // 新しいパスワードで入り直すので、前の失敗の表示は消す。
          status: "active",
          lastError: null,
          calendarError: null,
        })
        .where(eq(accounts.id, target.id))
        .returning(accountColumns);
      if (!row) return null;
      await recordChanges(tx, userId, "account", [row.id]);
      // 同期ワーカーが、メールの同期を始める。
      await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${row.id})`);
      return row;
    });
  }

  app.post("/", zValidator("json", createAccountBody), async (c) => {
    const input = c.req.valid("json");
    const user = c.var.user;

    // Gmail と iCloud の決まった接続先は IMAP。POP3 で受け取るなら接続先を指定してもらう。
    const preset =
      input.incomingProtocol === "imap" &&
      (input.provider === "gmail" || input.provider === "icloud")
        ? MAIL_PROVIDER_PRESETS[input.provider]
        : null;
    const imap = input.imap ?? preset?.imap;
    // smtp に null を渡したら受信専用 (送信サーバーを使わない)。
    const smtp = input.smtp === null ? null : (input.smtp ?? preset?.smtp);
    if (!imap || smtp === undefined) {
      return c.json({ error: "server_required" }, 400);
    }
    // 手動で設定した場合も、接続先が Gmail や iCloud ならそのサービスとして扱う。
    // POP3 で受け取るアカウントは、どのサービスでも汎用のアカウントとして扱う
    // (フォルダや送信済みの控えを、すべてこのアプリの中で持つため)。
    const provider: typeof input.provider =
      input.incomingProtocol === "pop3"
        ? "generic"
        : input.provider === "generic"
          ? (providerOfImapHost(imap.host) ?? "generic")
          : input.provider;
    const body = {
      ...input,
      imap,
      smtp,
      username: input.username ?? input.email,
      provider,
      // 決まった接続先 (Gmail、iCloud) は新しい TLS に対応しているので、許可を受け付けない。
      allowLegacyTls: provider === "generic" && input.allowLegacyTls === true,
    };

    if (!allowPrivateMailHosts) {
      for (const host of [body.imap.host, ...(smtp ? [smtp.host] : [])]) {
        const isPrivate = await resolvesToPrivateAddress(host).catch(
          () => null,
        );
        if (isPrivate === null) {
          return c.json({ error: "host_not_found", host }, 422);
        }
        if (isPrivate) {
          return c.json({ error: "host_not_allowed", host }, 422);
        }
      }
    }

    // 同じアドレスでも、受信サーバーかユーザー名が違えば別のアカウントとして扱う
    // (ドコモメールの IMAP と、同じアドレスのメッセージR/S の POP3 など)。
    const [existing] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(
          eq(accounts.userId, user.id),
          eq(accounts.email, body.email),
          sql`lower(${accounts.imapHost}) = ${body.imap.host.toLowerCase()}`,
          eq(accounts.username, body.username),
        ),
      );
    if (existing) {
      return c.json({ error: "account_exists" }, 409);
    }

    const verified = await verifyIncoming(body.incomingProtocol, {
      ...body.imap,
      username: body.username,
      password: body.password,
      allowLegacyTls: body.allowLegacyTls,
    });
    if (!verified.ok) {
      return c.json({ error: verified.reason, detail: verified.detail }, 422);
    }
    // 送信の設定の誤りも、追加する前に分かるようにする (受信専用なら確かめない)。
    const smtpVerified = smtp
      ? await verifySmtp({
          ...smtp,
          username: body.username,
          password: body.password,
          allowLegacyTls: body.allowLegacyTls,
          allowInsecure: allowPrivateMailHosts,
        })
      : ({ ok: true } as const);
    if (!smtpVerified.ok) {
      return c.json(
        {
          error:
            smtpVerified.reason === "legacy_tls_required"
              ? "legacy_tls_required"
              : `smtp_${smtpVerified.reason}`,
          detail: smtpVerified.detail,
        },
        422,
      );
    }

    // iCloud: メールとカレンダーは 1 つのアカウントにまとめる。
    // - 同じ Apple ID でカレンダーだけ追加したアカウントがあれば、そこにメールを足す。
    // - 同じアプリ用パスワードで iCloud カレンダー (CalDAV) に入れれば、カレンダーもオンにする
    //   (Google でログインした Gmail がカレンダーの権限も求めるのに合わせる。設定でオフにできる)。
    const icloudImap =
      body.provider === "icloud" && body.incomingProtocol === "imap";
    if (icloudImap) {
      const merged = await mergeIntoIcloudCalendarAccount(user.id, body, smtp);
      if (merged) return c.json({ account: publicAccount(merged) });
    }
    // 一般のメールサーバー: discover で見つかった CalDAV に、同じユーザー名とパスワードで入れるか。
    const genericCaldavUrl =
      body.provider === "generic" && input.calendar !== false && input.caldavUrl
        ? normalizeCaldavUrl(input.caldavUrl, allowPrivateMailHosts)
        : null;
    const genericCalendarVerified = genericCaldavUrl
      ? (
          await verifyCaldav(
            genericCaldavUrl,
            body.username,
            body.password,
          ).catch(() => ({ ok: false }))
        ).ok
      : false;
    const calendarVerified =
      icloudImap && input.calendar !== false
        ? (
            await verifyCaldav(
              ICLOUD_CALDAV_URL,
              body.username,
              body.password,
            ).catch(() => ({ ok: false }))
          ).ok
        : false;

    const account = await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(accounts)
        .values({
          userId: user.id,
          email: body.email,
          displayName: body.displayName || null,
          provider: body.provider,
          authType: "password",
          protocol: body.incomingProtocol,
          ...(body.incomingProtocol === "pop3" && body.pop
            ? {
                popLeaveOnServer: body.pop.leaveOnServer,
                popDeleteAfterDays: body.pop.leaveOnServer
                  ? body.pop.deleteAfterDays
                  : null,
              }
            : {}),
          imapHost: body.imap.host,
          imapPort: body.imap.port,
          imapSecure: body.imap.secure,
          smtpHost: smtp?.host ?? null,
          smtpPort: smtp?.port ?? null,
          smtpSecure: smtp?.secure ?? false,
          allowLegacyTls: body.allowLegacyTls,
          username: body.username,
          credentialsEncrypted: encryptCredentials(
            { type: "password", password: body.password },
            encryptionKey,
            user.id,
          ),
          ...(calendarVerified
            ? { calendarEnabled: true, caldavUrl: ICLOUD_CALDAV_URL }
            : genericCalendarVerified && genericCaldavUrl
              ? { calendarEnabled: true, caldavUrl: genericCaldavUrl }
              : {}),
        })
        .onConflictDoNothing()
        .returning(accountColumns);
      if (!row) return null;
      await tx.insert(changes).values({
        userId: user.id,
        entity: "account",
        entityId: row.id,
        op: "upsert",
      });
      // コミット時に同期ワーカーへ届き、すぐに同期が始まる。
      await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${row.id})`);
      return row;
    });
    if (!account) {
      return c.json({ error: "account_exists" }, 409);
    }
    return c.json(
      {
        account: publicAccount(account),
        // CalDAV も使おうとしたときだけ、入れたかを返す (入れなければメールだけで追加した)。
        ...(input.caldavUrl && input.calendar !== false
          ? { calendarGranted: genericCalendarVerified }
          : {}),
      },
      201,
    );
  });

  // Microsoft アカウント (Exchange Online、Outlook.com) の追加。
  // 1. authorize でログイン画面の URL を受け取り、ブラウザをそこへ移動する。
  // 2. ログイン後に Web へ戻ってきた code と state を complete に渡す。
  // complete はログイン済みの利用者しか呼べず、state を始めた本人かも確かめるので、
  // 他人に踏ませたリンクで自分のアプリに他人のメールボックスを紐づけることはできない。
  app.post(
    "/microsoft/authorize",
    zValidator("json", microsoftAuthorizeBody),
    async (c) => {
      if (!microsoft) {
        return c.json({ error: "microsoft_not_configured" }, 503);
      }
      const {
        accountId,
        app: fromApp,
        email,
        calendar,
        mail,
        shared,
        sharedMailbox,
      } = c.req.valid("json");
      const user = c.var.user;
      let loginHint: string | undefined = email;
      let withCalendar = calendar === true;
      let withMail = mail !== false;
      let withShared = shared === true || sharedMailbox !== undefined;
      if (accountId) {
        const select = (id: string) =>
          db
            .select({
              id: accounts.id,
              email: accounts.email,
              calendarEnabled: accounts.calendarEnabled,
              mailEnabled: accounts.mailEnabled,
              sharedParentId: accounts.sharedParentId,
            })
            .from(accounts)
            .where(
              and(
                eq(accounts.id, id),
                eq(accounts.userId, user.id),
                eq(accounts.protocol, "graph"),
              ),
            );
        let [row] = await select(accountId);
        // 共有メールボックスのログインし直しは、権限を持つ親のアカウントでログインする。
        if (row?.sharedParentId) [row] = await select(row.sharedParentId);
        if (!row) {
          return c.json({ error: "not_found" }, 404);
        }
        loginHint = row.email;
        withCalendar = calendar ?? row.calendarEnabled;
        withMail = mail ?? row.mailEnabled;
        if (shared === undefined && !withShared) {
          const [child] = await db
            .select({ id: accounts.id })
            .from(accounts)
            .where(eq(accounts.sharedParentId, row.id))
            .limit(1);
          withShared = child !== undefined;
        }
      }
      // 共有メールボックスはメールの権限の上に成り立つ。
      if (withShared && !withMail) {
        return c.json({ error: "mail_required" }, 400);
      }
      // メールもカレンダーも求めないログインでは、何も使えない。
      if (!withMail && !withCalendar) {
        return c.json({ error: "feature_required" }, 400);
      }
      const url = createMicrosoftAuthorizeUrl({
        config: microsoft.config,
        redirectUri: microsoft.redirectUri,
        userId: user.id,
        encryptionKey,
        loginHint,
        calendar: withCalendar,
        mail: withMail,
        shared: withShared,
        sharedMailbox: sharedMailbox
          ? {
              email: sharedMailbox.email.trim(),
              sentTo: sharedMailbox.sentTo,
              ...(sharedMailbox.displayName
                ? { displayName: sharedMailbox.displayName }
                : {}),
            }
          : undefined,
      });
      return c.json({ url: markAppState(url, fromApp) });
    },
  );

  app.post(
    "/microsoft/complete",
    zValidator("json", microsoftCompleteBody),
    async (c) => {
      if (!microsoft) {
        return c.json({ error: "microsoft_not_configured" }, 503);
      }
      const body = c.req.valid("json");
      const user = c.var.user;
      const opened = openMicrosoftState({
        state: unmarkAppState(body.state),
        userId: user.id,
        encryptionKey,
      });
      if (!opened) {
        return c.json({ error: "invalid_state" }, 400);
      }

      let refreshToken: string;
      let scope: string;
      let accessToken: string;
      let profile: Awaited<ReturnType<typeof fetchMicrosoftProfile>>;
      try {
        const tokens = await exchangeMicrosoftCode(
          microsoft.config,
          {
            code: body.code,
            verifier: opened.verifier,
            redirectUri: microsoft.redirectUri,
          },
          fetchImpl,
        );
        if (!tokens.refreshToken) {
          return c.json({ error: "no_refresh_token" }, 422);
        }
        refreshToken = tokens.refreshToken;
        scope = tokens.scope;
        accessToken = tokens.accessToken;
        profile = await fetchMicrosoftProfile(tokens.accessToken, fetchImpl);
      } catch (error) {
        const detail = error instanceof Error ? error.message : "";
        // 接続に失敗した場合は、cause に DNS、タイムアウト、TLS などの理由が入っている。
        console.error("Microsoft のログインを完了できませんでした。", error);
        return c.json(
          {
            error:
              error instanceof MicrosoftOAuthError
                ? "oauth_failed"
                : "connection_failed",
            detail,
          },
          422,
        );
      }

      const credentialsEncrypted = encryptCredentials(
        { type: "oauth2", refreshToken },
        encryptionKey,
        user.id,
      );
      // 同意画面でカレンダーの権限を外されたら、メールだけで追加する (calendarGranted: false)。
      // 再ログインで外された場合も、使えない権限でカレンダーをオンのまま残さない。
      const calendarGranted = hasMicrosoftCalendarScope(scope);
      const mailGranted = hasMicrosoftMailScope(scope);
      // メールを求めたのに許可されなかった、または何も使える権限が無いときは追加しない。
      if ((opened.mail && !mailGranted) || (!mailGranted && !calendarGranted)) {
        return c.json({ error: "scope_missing" }, 422);
      }
      const oauth = {
        credentialsEncrypted,
        oauthScopes: scope || null,
        ...calendarSettingsAfterLogin(opened.calendar, calendarGranted),
        ...mailSettingsAfterLogin(opened.mail, mailGranted),
      };
      const result = await db.transaction(async (tx) => {
        const sameAddress = await tx
          .select({
            id: accounts.id,
            protocol: accounts.protocol,
            calendarEnabled: accounts.calendarEnabled,
          })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, user.id),
              // Microsoft のアドレスは大文字と小文字を区別しない。
              sql`lower(${accounts.email}) = ${profile.email.toLowerCase()}`,
              // 共有メールボックスにはログインできないので、相手にしない。
              isNull(accounts.sharedParentId),
            ),
          );
        // 同じアドレスのアカウントが複数あれば、Microsoft Graph のものを選ぶ。
        const existing =
          sameAddress.find((row) => row.protocol === "graph") ?? sameAddress[0];
        // 同じアドレスを IMAP で追加済みなら、二重に取り込まないよう断る。
        if (existing && existing.protocol !== "graph") return null;

        // 追加済みの Microsoft アカウントなら再ログイン。認証情報を入れ替えて同期を再開する。
        const [row] = existing
          ? await tx
              .update(accounts)
              .set({
                ...oauth,
                status: "active",
                lastError: null,
                calendarError: null,
              })
              .where(eq(accounts.id, existing.id))
              .returning(accountColumns)
          : await tx
              .insert(accounts)
              .values({
                ...oauth,
                userId: user.id,
                email: profile.email,
                displayName: body.displayName || profile.displayName,
                provider: "microsoft",
                authType: "oauth2",
                protocol: "graph",
                username: profile.email,
              })
              .onConflictDoNothing()
              .returning(accountColumns);
        if (!row) return null;
        await tx.insert(changes).values({
          userId: user.id,
          entity: "account",
          entityId: row.id,
          op: "upsert",
        });
        await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${row.id})`);
        if (existing) {
          // 親のログインし直しで、止まっていた共有メールボックスの同期も再開する。
          const children = await tx
            .update(accounts)
            .set({ status: "active", lastError: null })
            .where(
              and(
                eq(accounts.sharedParentId, row.id),
                eq(accounts.status, "auth_required"),
              ),
            )
            .returning({ id: accounts.id });
          for (const child of children) {
            await tx.insert(changes).values({
              userId: user.id,
              entity: "account",
              entityId: child.id,
              op: "upsert",
            });
            await tx.execute(
              sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${child.id})`,
            );
          }
        }
        return {
          account: row,
          created: !existing,
          calendarDisabled:
            existing?.calendarEnabled === true && !calendarGranted,
        };
      });
      if (!result) {
        return c.json({ error: "account_exists" }, 409);
      }
      fetchPhotoAfterLogin(result.account, {
        kind: "microsoft",
        accessToken,
      });
      // ログインの前に頼まれていた共有メールボックスを足す。
      let sharedMailbox:
        | { account: ReturnType<typeof publicAccount> }
        | { error: string }
        | undefined;
      if (opened.sharedMailbox) {
        if (!hasMicrosoftSharedScope(scope)) {
          sharedMailbox = { error: "consent_required" };
        } else {
          const added = await addSharedMailbox(
            {
              id: result.account.id,
              userId: user.id,
              email: result.account.email,
              credentialsEncrypted,
            },
            opened.sharedMailbox,
            accessToken,
          );
          sharedMailbox =
            "account" in added
              ? { account: publicAccount(added.account) }
              : { error: added.error };
        }
      }
      return c.json(
        {
          account: publicAccount(result.account),
          calendarGranted,
          calendarRequested: opened.calendar,
          calendarDisabled: result.calendarDisabled,
          mailGranted,
          ...(sharedMailbox ? { sharedMailbox } : {}),
        },
        result.created ? 201 : 200,
      );
    },
  );

  // Gmail アカウントの追加 (Google でログイン)。流れは Microsoft と同じ。
  // 受け取ったトークンで、IMAP / SMTP に XOAUTH2 でログインする。
  app.post(
    "/google/authorize",
    zValidator("json", oauthAuthorizeBody),
    async (c) => {
      if (!google) {
        return c.json({ error: "google_not_configured" }, 503);
      }
      const {
        accountId,
        app: fromApp,
        email,
        calendar,
        mail,
      } = c.req.valid("json");
      const user = c.var.user;
      let loginHint: string | undefined = email;
      let withCalendar = calendar === true;
      let withMail = mail !== false;
      if (accountId) {
        const [row] = await db
          .select({
            email: accounts.email,
            calendarEnabled: accounts.calendarEnabled,
            mailEnabled: accounts.mailEnabled,
          })
          .from(accounts)
          .where(
            and(
              eq(accounts.id, accountId),
              eq(accounts.userId, user.id),
              eq(accounts.provider, "gmail"),
            ),
          );
        if (!row) {
          return c.json({ error: "not_found" }, 404);
        }
        loginHint = row.email;
        // Google は求めた権限だけのトークンを返すので、使っている権限も求め直す。
        withCalendar = calendar ?? row.calendarEnabled;
        withMail = mail ?? row.mailEnabled;
      }
      if (!withMail && !withCalendar) {
        return c.json({ error: "feature_required" }, 400);
      }
      const url = createGoogleAuthorizeUrl({
        config: google.config,
        redirectUri: google.redirectUri,
        userId: user.id,
        encryptionKey,
        loginHint,
        calendar: withCalendar,
        mail: withMail,
      });
      return c.json({ url: markAppState(url, fromApp) });
    },
  );

  app.post(
    "/google/complete",
    zValidator("json", microsoftCompleteBody),
    async (c) => {
      if (!google) {
        return c.json({ error: "google_not_configured" }, 503);
      }
      const body = c.req.valid("json");
      const user = c.var.user;
      const opened = openGoogleState({
        state: unmarkAppState(body.state),
        userId: user.id,
        encryptionKey,
      });
      if (!opened) {
        return c.json({ error: "invalid_state" }, 400);
      }

      const preset = MAIL_PROVIDER_PRESETS.gmail;
      let refreshToken: string;
      let scope: string;
      let accessToken: string;
      let email: string;
      try {
        const tokens = await exchangeGoogleCode(
          google.config,
          {
            code: body.code,
            verifier: opened.verifier,
            redirectUri: google.redirectUri,
          },
          fetchImpl,
        );
        // 同意画面では権限を個別に外せる。求めたメールの権限が無ければ同期できない。
        // カレンダーだけで追加するときも、カレンダーの権限が無ければ使えるものが無い。
        if (
          (opened.mail && !hasGmailScope(tokens.scope)) ||
          (!hasGmailScope(tokens.scope) &&
            !hasGoogleCalendarScope(tokens.scope))
        ) {
          return c.json({ error: "scope_missing" }, 422);
        }
        if (!tokens.refreshToken) {
          return c.json({ error: "no_refresh_token" }, 422);
        }
        refreshToken = tokens.refreshToken;
        scope = tokens.scope;
        accessToken = tokens.accessToken;
        email = await fetchGoogleEmail(tokens.accessToken, fetchImpl);
        // Google Workspace では管理者が IMAP を止めていることがある。保存する前に確かめる
        // (メールを使うときだけ)。
        const verified = hasGmailScope(tokens.scope)
          ? await verifyImap({
              ...preset.imap,
              username: email,
              accessToken: tokens.accessToken,
            })
          : ({ ok: true } as const);
        if (!verified.ok) {
          return c.json(
            {
              error:
                verified.reason === "auth_failed"
                  ? "imap_unavailable"
                  : "connection_failed",
              detail: verified.detail,
            },
            422,
          );
        }
      } catch (error) {
        const detail = error instanceof Error ? error.message : "";
        console.error("Google のログインを完了できませんでした。", error);
        return c.json(
          {
            error:
              error instanceof GoogleOAuthError
                ? "oauth_failed"
                : "connection_failed",
            detail,
          },
          422,
        );
      }

      const settings = {
        authType: "oauth2" as const,
        imapHost: preset.imap.host,
        imapPort: preset.imap.port,
        imapSecure: preset.imap.secure,
        smtpHost: preset.smtp.host,
        smtpPort: preset.smtp.port,
        smtpSecure: preset.smtp.secure,
        username: email,
        credentialsEncrypted: encryptCredentials(
          { type: "oauth2", refreshToken },
          encryptionKey,
          user.id,
        ),
        oauthScopes: scope || null,
      };
      // 同意画面でカレンダーの権限だけ外された場合は、メールだけで追加する (calendarGranted: false)。
      // 再ログインで外された場合も、使えない権限でカレンダーをオンのまま残さない。
      const calendarGranted = hasGoogleCalendarScope(scope);
      const mailGranted = hasGmailScope(scope);
      const calendarSettings = {
        ...calendarSettingsAfterLogin(opened.calendar, calendarGranted),
        ...mailSettingsAfterLogin(opened.mail, mailGranted),
      };
      const result = await db.transaction(async (tx) => {
        const sameAddress = await tx
          .select({
            id: accounts.id,
            provider: accounts.provider,
            calendarEnabled: accounts.calendarEnabled,
          })
          .from(accounts)
          .where(
            and(
              eq(accounts.userId, user.id),
              sql`lower(${accounts.email}) = ${email.toLowerCase()}`,
            ),
          );
        // 同じアドレスのアカウントが複数あれば、Gmail のものを選ぶ。
        const existing =
          sameAddress.find((row) => row.provider === "gmail") ?? sameAddress[0];
        // 同じアドレスを Gmail 以外の設定で追加済みなら、二重に取り込まないよう断る。
        if (existing && existing.provider !== "gmail") return null;

        // 追加済みの Gmail アカウントなら再ログイン (アプリ パスワードからの切り替えも含む)。
        // 認証情報を入れ替えて同期を再開する。
        const [row] = existing
          ? await tx
              .update(accounts)
              .set({
                ...settings,
                ...calendarSettings,
                status: "active",
                lastError: null,
                calendarError: null,
              })
              .where(eq(accounts.id, existing.id))
              .returning(accountColumns)
          : await tx
              .insert(accounts)
              .values({
                ...settings,
                ...calendarSettings,
                userId: user.id,
                email,
                displayName: body.displayName || null,
                provider: "gmail",
              })
              .onConflictDoNothing()
              .returning(accountColumns);
        if (!row) return null;
        await tx.insert(changes).values({
          userId: user.id,
          entity: "account",
          entityId: row.id,
          op: "upsert",
        });
        await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${row.id})`);
        return {
          account: row,
          created: !existing,
          calendarDisabled:
            existing?.calendarEnabled === true && !calendarGranted,
        };
      });
      if (!result) {
        return c.json({ error: "account_exists" }, 409);
      }
      if (hasGoogleProfileScope(scope)) {
        fetchPhotoAfterLogin(result.account, { kind: "google", accessToken });
      }
      return c.json(
        {
          account: publicAccount(result.account),
          calendarGranted,
          calendarRequested: opened.calendar,
          calendarDisabled: result.calendarDisabled,
          mailGranted,
        },
        result.created ? 201 : 200,
      );
    },
  );

  /**
   * アカウントの設定 (署名、表示名、色など) を変える。指定した項目だけを変える。
   * メールとカレンダーの切り替え (mailEnabled / calendarEnabled) は、同期ワーカーに知らせる。
   */
  app.patch(
    "/:id",
    zValidator("param", idParam),
    zValidator("json", updateAccountBody),
    async (c) => {
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const user = c.var.user;
      const account = await db.transaction(async (tx) => {
        // メールとカレンダーの切り替え。いまの値と、カレンダーの権限を確かめる。
        let flagsChanged = false;
        if (
          body.mailEnabled !== undefined ||
          body.calendarEnabled !== undefined
        ) {
          const [current] = await tx
            .select({
              provider: accounts.provider,
              authType: accounts.authType,
              protocol: accounts.protocol,
              oauthScopes: accounts.oauthScopes,
              imapHost: accounts.imapHost,
              mailEnabled: accounts.mailEnabled,
              calendarEnabled: accounts.calendarEnabled,
              sharedParentId: accounts.sharedParentId,
            })
            .from(accounts)
            .where(and(eq(accounts.id, id), eq(accounts.userId, user.id)))
            .for("update");
          if (!current) return null;
          // 共有メールボックスはメールだけ。
          if (body.calendarEnabled === true && current.sharedParentId) {
            return "calendar_unavailable" as const;
          }
          if (
            body.calendarEnabled === true &&
            calendarConsentOf(current) === "required"
          ) {
            return "consent_required" as const;
          }
          // カレンダーだけで追加した Google / Microsoft のアカウントは、メールの権限を足すログインが要る。
          if (
            body.mailEnabled === true &&
            mailConsentOf(current) === "required"
          ) {
            return "mail_consent_required" as const;
          }
          // メールの接続先が無いアカウント (CalDAV だけで追加したもの) は、メールを使えない。
          if (
            body.mailEnabled === true &&
            current.protocol !== "graph" &&
            current.imapHost === null
          ) {
            return "mail_unavailable" as const;
          }
          // メールとカレンダーを両方オフにはできない (使わないなら、アカウントを削除してもらう)。
          if (
            !(body.mailEnabled ?? current.mailEnabled) &&
            !(body.calendarEnabled ?? current.calendarEnabled)
          ) {
            return "feature_required" as const;
          }
          flagsChanged =
            (body.mailEnabled !== undefined &&
              body.mailEnabled !== current.mailEnabled) ||
            (body.calendarEnabled !== undefined &&
              body.calendarEnabled !== current.calendarEnabled);
        }
        const [row] = await tx
          .update(accounts)
          .set({
            ...(body.mailEnabled !== undefined
              ? { mailEnabled: body.mailEnabled }
              : {}),
            ...(body.calendarEnabled !== undefined
              ? {
                  calendarEnabled: body.calendarEnabled,
                  // 止めたら、カレンダーの同期の失敗の表示も消す。
                  ...(body.calendarEnabled ? {} : { calendarError: null }),
                }
              : {}),
            ...(body.signatureHtml !== undefined
              ? { signatureHtml: body.signatureHtml?.trim() || null }
              : {}),
            ...(body.displayName !== undefined
              ? { displayName: body.displayName?.trim() || null }
              : {}),
            ...(body.color !== undefined ? { color: body.color } : {}),
            ...(body.icon !== undefined ? { icon: body.icon } : {}),
            ...(body.photoIcon !== undefined
              ? { photoIcon: body.photoIcon }
              : {}),
            ...(body.allowLegacyTls !== undefined
              ? { allowLegacyTls: body.allowLegacyTls }
              : {}),
            ...(body.pushConnections !== undefined
              ? { pushConnections: body.pushConnections }
              : {}),
            ...(body.notifyNewMail !== undefined
              ? { notifyNewMail: body.notifyNewMail }
              : {}),
            ...(body.popLeaveOnServer !== undefined
              ? { popLeaveOnServer: body.popLeaveOnServer }
              : {}),
            ...(body.composeFormat !== undefined
              ? { composeFormat: body.composeFormat }
              : {}),
            ...(body.popDeleteAfterDays !== undefined
              ? { popDeleteAfterDays: body.popDeleteAfterDays }
              : {}),
            ...(body.sharedSentTo !== undefined
              ? { sharedSentTo: body.sharedSentTo }
              : {}),
          })
          .where(
            and(
              eq(accounts.id, id),
              eq(accounts.userId, user.id),
              // TLS の設定は IMAP / POP3 でつなぐアカウントに、接続の本数の設定は
              // IMAP のアカウントに、サーバーに残す設定は POP3 のアカウントにしか無い。
              body.pushConnections !== undefined
                ? eq(accounts.protocol, "imap")
                : undefined,
              body.allowLegacyTls !== undefined
                ? ne(accounts.protocol, "graph")
                : undefined,
              body.popLeaveOnServer !== undefined ||
                body.popDeleteAfterDays !== undefined
                ? eq(accounts.protocol, "pop3")
                : undefined,
              // 控えの置き場所は共有メールボックスにしか無い。
              body.sharedSentTo !== undefined
                ? isNotNull(accounts.sharedParentId)
                : undefined,
            ),
          )
          .returning(accountColumns);
        if (!row) return null;
        if (
          flagsChanged ||
          body.allowLegacyTls !== undefined ||
          body.pushConnections !== undefined ||
          body.popLeaveOnServer !== undefined ||
          body.popDeleteAfterDays !== undefined ||
          body.sharedSentTo !== undefined
        ) {
          // 同期ワーカーが、新しい設定でつなぎ直す (メールとカレンダーの同期の起動と停止も)。
          await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${id})`);
        }
        // ほかの端末にも、新しい設定が届くようにする。
        const [change] = await tx
          .insert(changes)
          .values({
            userId: user.id,
            entity: "account",
            entityId: id,
            op: "upsert",
          })
          .returning({ seq: changes.seq });
        if (change) {
          const payload: ChangeNotification = {
            userId: user.id,
            seq: change.seq.toString(),
          };
          await tx.execute(
            sql`select pg_notify(${CHANNEL_CHANGES}, ${JSON.stringify(payload)})`,
          );
        }
        return row;
      });
      if (!account) {
        return c.json({ error: "not_found" }, 404);
      }
      if (
        account === "consent_required" ||
        account === "mail_unavailable" ||
        account === "mail_consent_required" ||
        account === "feature_required" ||
        account === "calendar_unavailable"
      ) {
        return c.json({ error: account }, 409);
      }
      return c.json({ account: publicAccount(account) });
    },
  );

  /** 変更後の接続先の設定を組み立てる。パスワードを省いたら保存済みのものを使う。 */
  async function serverSettingsOf(
    userId: string,
    id: string,
    body: z.infer<typeof serverSettingsBody>,
  ) {
    const [account] = await db
      .select({
        protocol: accounts.protocol,
        authType: accounts.authType,
        provider: accounts.provider,
        allowLegacyTls: accounts.allowLegacyTls,
        credentialsEncrypted: accounts.credentialsEncrypted,
        imapHost: accounts.imapHost,
        imapSecure: accounts.imapSecure,
        smtpHost: accounts.smtpHost,
        smtpSecure: accounts.smtpSecure,
      })
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
    if (!account) return { error: "not_found" as const };
    // Microsoft Graph でつなぐアカウントは IMAP / SMTP を使わない (ログインし直しだけ)。
    if (account.protocol === "graph") {
      return { error: "not_editable" as const };
    }
    // Google でログインした Gmail は、アプリ パスワードを入れればパスワードでの接続に切り替えられる。
    if (account.authType !== "password" && body.password === undefined) {
      return { error: "password_required" as const };
    }
    let password = body.password;
    // 保存済みのパスワードは、保存したときと同じサーバーにだけ送る。ホストを変えるときと
    // 暗号化を外すときは、パスワードを入れ直してもらう。
    if (password === undefined && sendsPasswordElsewhere(account, body)) {
      return { error: "password_required" as const };
    }
    if (password === undefined) {
      const credentials = decryptCredentials(
        account.credentialsEncrypted,
        encryptionKey,
        userId,
      );
      if (credentials.type !== "password") {
        return { error: "not_editable" as const };
      }
      password = credentials.password;
    }
    const protocol = body.incomingProtocol ?? account.protocol;
    // POP3 で受け取るアカウントは、どのサービスでも汎用のアカウントとして扱う。
    const provider: typeof account.provider =
      protocol === "pop3"
        ? "generic"
        : account.provider === "generic" ||
            account.provider === "icloud" ||
            account.protocol === "pop3"
          ? (providerOfImapHost(body.imap.host) ?? "generic")
          : account.provider;
    return {
      settings: {
        incomingProtocol: protocol,
        protocolChanged: protocol !== account.protocol,
        pop: body.pop ?? null,
        imap: body.imap,
        smtp: body.smtp,
        username: body.username,
        password,
        provider,
        allowLegacyTls:
          provider === "generic" &&
          (body.allowLegacyTls ?? account.allowLegacyTls),
      },
    };
  }

  /** 接続先の変更を保存せずに、受信と送信へログインできるかだけを確かめる。 */
  app.post(
    "/:id/server/test",
    zValidator("param", idParam),
    zValidator("json", serverSettingsBody),
    async (c) => {
      const { id } = c.req.valid("param");
      const prepared = await serverSettingsOf(
        c.var.user.id,
        id,
        c.req.valid("json"),
      );
      if ("error" in prepared) {
        return c.json(
          { error: prepared.error },
          prepared.error === "not_found" ? 404 : 400,
        );
      }
      const checks = await checkServers(prepared.settings);
      return c.json({ ok: checks.imap.ok && checks.smtp.ok, ...checks });
    },
  );

  /**
   * 追加済みアカウントの接続先 (ホスト、ポート、TLS、ユーザー名、パスワード) を変える。
   * 受信と送信の両方へログインできたときだけ保存し、同期をつなぎ直す。
   */
  app.put(
    "/:id/server",
    zValidator("param", idParam),
    zValidator("json", serverSettingsBody),
    async (c) => {
      const { id } = c.req.valid("param");
      const user = c.var.user;
      const prepared = await serverSettingsOf(user.id, id, c.req.valid("json"));
      if ("error" in prepared) {
        return c.json(
          { error: prepared.error },
          prepared.error === "not_found" ? 404 : 400,
        );
      }
      const { settings } = prepared;
      const checks = await checkServers(settings);
      if (!checks.imap.ok || !checks.smtp.ok) {
        return c.json(
          { error: "verification_failed", ok: false, ...checks },
          422,
        );
      }
      const account = await db.transaction(async (tx) => {
        const [row] = await tx
          .update(accounts)
          .set({
            protocol: settings.incomingProtocol,
            ...(settings.incomingProtocol === "pop3" && settings.pop
              ? {
                  popLeaveOnServer: settings.pop.leaveOnServer,
                  popDeleteAfterDays: settings.pop.leaveOnServer
                    ? settings.pop.deleteAfterDays
                    : null,
                }
              : {}),
            imapHost: settings.imap.host,
            imapPort: settings.imap.port,
            imapSecure: settings.imap.secure,
            smtpHost: settings.smtp?.host ?? null,
            smtpPort: settings.smtp?.port ?? null,
            smtpSecure: settings.smtp?.secure ?? false,
            username: settings.username,
            provider: settings.provider,
            authType: "password",
            allowLegacyTls: settings.allowLegacyTls,
            credentialsEncrypted: encryptCredentials(
              { type: "password", password: settings.password },
              encryptionKey,
              user.id,
            ),
            // 直したので、止まっていた同期を再開する。
            status: "active",
            lastError: null,
          })
          .where(
            and(
              eq(accounts.id, id),
              eq(accounts.userId, user.id),
              ne(accounts.protocol, "graph"),
            ),
          )
          .returning(accountColumns);
        if (!row) return null;
        if (settings.protocolChanged) {
          // 受信の方式を変えた。フォルダもメールの ID も方式ごとに違うので、
          // 取り込み済みのものを消して、新しい方式で取り込み直す。
          await resetMailData(tx, user.id, id);
        }
        await recordChanges(tx, user.id, "account", [id]);
        // 同期ワーカーが、新しい接続先でつなぎ直す。
        await tx.execute(sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${id})`);
        return row;
      });
      if (!account) {
        return c.json({ error: "not_found" }, 404);
      }
      return c.json({ account: publicAccount(account) });
    },
  );

  /**
   * Microsoft (Graph) のアカウントに、共有メールボックスを足す。親のアカウントが共有の権限
   * (MICROSOFT_SHARED_SCOPES) に同意していなければ 409 consent_required を返すので、
   * authorize に sharedMailbox を付けてログインし直してもらう (ログイン後に足される)。
   */
  app.post(
    "/:id/shared-mailboxes",
    zValidator("param", idParam),
    zValidator("json", sharedMailboxBody),
    async (c) => {
      if (!microsoft) {
        return c.json({ error: "microsoft_not_configured" }, 503);
      }
      const { id } = c.req.valid("param");
      const body = c.req.valid("json");
      const user = c.var.user;
      const [parent] = await db
        .select({
          id: accounts.id,
          userId: accounts.userId,
          email: accounts.email,
          credentialsEncrypted: accounts.credentialsEncrypted,
          oauthScopes: accounts.oauthScopes,
          mailEnabled: accounts.mailEnabled,
          status: accounts.status,
        })
        .from(accounts)
        .where(
          and(
            eq(accounts.id, id),
            eq(accounts.userId, user.id),
            eq(accounts.protocol, "graph"),
            isNull(accounts.sharedParentId),
          ),
        );
      if (!parent) return c.json({ error: "not_found" }, 404);
      if (!parent.mailEnabled) {
        return c.json({ error: "mail_required" }, 409);
      }
      // 記録した権限に共有の権限が無ければ、トークンを取りに行く前にログインし直してもらう。
      if (
        !parent.oauthScopes ||
        !hasMicrosoftSharedScope(parent.oauthScopes) ||
        parent.status === "auth_required"
      ) {
        return c.json({ error: "consent_required" }, 409);
      }
      const added = await addSharedMailbox(parent, {
        email: body.email,
        sentTo: body.sentTo ?? "shared",
        ...(body.displayName ? { displayName: body.displayName } : {}),
      });
      if ("account" in added) {
        return c.json({ account: publicAccount(added.account) }, 201);
      }
      const status =
        added.error === "consent_required" || added.error === "account_exists"
          ? 409
          : added.error === "microsoft_not_configured"
            ? 503
            : added.error === "connection_failed"
              ? 502
              : 422;
      return c.json(
        {
          error: added.error,
          ...(added.detail ? { detail: added.detail } : {}),
        },
        status,
      );
    },
  );

  app.delete("/:id", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const user = c.var.user;
    const deleted = await db.transaction(async (tx) => {
      // 親を消すと共有メールボックスも消える (外部キーの cascade)。端末にも消えたことを知らせる。
      const children = await tx
        .select({ id: accounts.id })
        .from(accounts)
        .where(
          and(eq(accounts.sharedParentId, id), eq(accounts.userId, user.id)),
        );
      const [row] = await tx
        .delete(accounts)
        .where(and(eq(accounts.id, id), eq(accounts.userId, user.id)))
        .returning({ id: accounts.id });
      if (!row) return false;
      for (const deletedId of [id, ...children.map((child) => child.id)]) {
        await tx.insert(changes).values({
          userId: user.id,
          entity: "account",
          entityId: deletedId,
          op: "delete",
        });
        await tx.execute(
          sql`select pg_notify(${CHANNEL_ACCOUNTS}, ${deletedId})`,
        );
      }
      return true;
    });
    if (!deleted) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.body(null, 204);
  });

  /** 次の定期確認を待たずに、いますぐ全フォルダを確認させる。 */
  app.post("/:id/sync", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, c.var.user.id)));
    if (!account) {
      return c.json({ error: "not_found" }, 404);
    }
    // 操作を積んだときと同じ知らせ。同期ワーカーはキューを処理したあと、全フォルダを確認する。
    await db.execute(sql`select pg_notify(${CHANNEL_OUTBOX}, ${id})`);
    return c.body(null, 204);
  });

  /**
   * アカウントのプロフィール写真。本人のアカウントだけ。写真が無ければ 404。
   * 端末は accounts の photoHash を ?v= に付けて取るので、同じ URL の中身は変わらない。
   */
  app.get("/:id/photo", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const [row] = await db
      .select({
        contentType: accountPhotos.contentType,
        data: accountPhotos.data,
        hash: accountPhotos.hash,
      })
      .from(accountPhotos)
      .innerJoin(accounts, eq(accountPhotos.accountId, accounts.id))
      .where(and(eq(accounts.id, id), eq(accounts.userId, c.var.user.id)));
    if (!row?.data || !row.contentType || !row.hash) {
      return c.json({ error: "not_found" }, 404);
    }
    const etag = `"${row.hash}"`;
    const headers = {
      "Cache-Control": "private, max-age=86400",
      ETag: etag,
      "X-Photo-Hash": row.hash,
      "X-Content-Type-Options": "nosniff",
    };
    if (c.req.header("if-none-match") === etag) {
      return c.body(null, 304, headers);
    }
    return c.body(new Uint8Array(row.data), 200, {
      ...headers,
      "Content-Type": row.contentType,
    });
  });

  /**
   * 利用者が選んだ画像を、アカウントの写真にする。本文が画像そのもの (端末で正方形に縮めたもの)。
   * Google / Microsoft の写真より優先し、取得元の写真で上書きしない。
   */
  app.put("/:id/photo", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const userId = c.var.user.id;
    const declared = Number(c.req.header("content-length"));
    if (Number.isFinite(declared) && declared > MAX_ACCOUNT_PHOTO_BYTES) {
      return c.json(
        { error: "photo_too_large", limit: MAX_ACCOUNT_PHOTO_BYTES },
        413,
      );
    }
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
    if (!account) {
      return c.json({ error: "not_found" }, 404);
    }
    const data = await readLimitedBody(c.req.raw, MAX_ACCOUNT_PHOTO_BYTES);
    if (data === "too_large") {
      return c.json(
        { error: "photo_too_large", limit: MAX_ACCOUNT_PHOTO_BYTES },
        413,
      );
    }
    const image = accountPhotoFromUpload(data);
    if (!image) {
      return c.json({ error: "unsupported_image" }, 415);
    }
    await saveAccountPhoto(
      db,
      { id, userId },
      { source: "upload", image, remoteTag: null },
    );
    const [row] = await db
      .select(accountColumns)
      .from(accounts)
      .where(eq(accounts.id, id));
    if (!row) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ account: publicAccount(row) });
  });

  /** 載せた画像を外す。Google / Microsoft のアカウントは、次に確かめるときに取得元の写真に戻る。 */
  app.delete("/:id/photo", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const userId = c.var.user.id;
    const [account] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(and(eq(accounts.id, id), eq(accounts.userId, userId)));
    if (!account) {
      return c.json({ error: "not_found" }, 404);
    }
    await removeUploadedAccountPhoto(db, { id, userId });
    const [row] = await db
      .select(accountColumns)
      .from(accounts)
      .where(eq(accounts.id, id));
    if (!row) {
      return c.json({ error: "not_found" }, 404);
    }
    return c.json({ account: publicAccount(row) });
  });

  app.get("/:id/mailboxes", zValidator("param", idParam), async (c) => {
    const { id } = c.req.valid("param");
    const rows = await db
      .select({
        id: mailboxes.id,
        parentId: mailboxes.parentId,
        path: mailboxes.path,
        name: mailboxes.name,
        specialUse: mailboxes.specialUse,
        detectedSpecialUse: mailboxes.detectedSpecialUse,
        roleOverride: mailboxes.roleOverride,
        displayName: mailboxes.displayName,
        icon: mailboxes.icon,
        color: mailboxes.color,
        sortOrder: mailboxes.sortOrder,
        lastSyncedAt: mailboxes.lastSyncedAt,
      })
      .from(mailboxes)
      .innerJoin(accounts, eq(mailboxes.accountId, accounts.id))
      .where(and(eq(accounts.id, id), eq(accounts.userId, c.var.user.id)))
      .orderBy(asc(mailboxes.path));
    return c.json({ mailboxes: rows });
  });

  return app;
}
