import {
  type CalendarSyncNotification,
  CHANNEL_CALENDAR_SYNC,
  CHANNEL_GRAPH_PUSH,
} from "@orbit/core";
import type { Database } from "@orbit/db";
import { sql } from "drizzle-orm";
import { type Context, Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import type { AdminAuth } from "./admin-auth.js";
import type { Auth } from "./auth.js";
import {
  type AppEnv,
  type RouteDeps,
  requireUser,
  withoutCookies,
} from "./context.js";
import type { SetupCode } from "./lib/admin-setup.js";
import {
  AUTH_STATE_HEADER,
  withAuthStateCookie,
  withAuthStateHeader,
} from "./lib/auth-state.js";
import type { EventsHub } from "./lib/events-hub.js";
import {
  createGooglePlaces,
  loadGooglePlacesConfig,
} from "./lib/google-places.js";
import {
  isPasswordLoginPath,
  passwordLoginEnabled,
  verifyEmailForDisabledUser,
} from "./lib/login-policy.js";
import {
  createMapTiles,
  loadMapTileConfig,
  type MapTileService,
} from "./lib/map-tiles.js";
import { createPlacePickStore } from "./lib/place-picks.js";
import {
  createPlaceSearch,
  loadPlaceSearchConfig,
  type PlaceSearchService,
} from "./lib/place-search.js";
import {
  createSenderIconService,
  defaultIconDeps,
  iconCacheBuild,
  type SenderIconService,
} from "./lib/sender-icons.js";
import { createSsoClientResolver } from "./lib/sso-providers.js";
import type { SystemMailer } from "./lib/system-mail.js";
import type { BuildInfo, UpdatePolicy } from "./lib/update-policy.js";
import { accountRoutes } from "./routes/accounts.js";
import { adminRoutes } from "./routes/admin.js";
import { attachmentRoutes } from "./routes/attachments.js";
import { caldavAccountRoutes } from "./routes/calendar-accounts-caldav.js";
import { calendarConflictRoutes } from "./routes/calendar-conflicts.js";
import {
  GOOGLE_CALENDAR_WEBHOOK_PATH,
  googleCalendarWebhookRoutes,
} from "./routes/calendar-webhook-google.js";
import {
  MICROSOFT_CALENDAR_WEBHOOK_PATH,
  microsoftCalendarWebhookRoutes,
} from "./routes/calendar-webhook-microsoft.js";
import { calendarRoutes } from "./routes/calendars.js";
import { contactRoutes } from "./routes/contacts.js";
import { draftRoutes } from "./routes/drafts.js";
import { eventLocationRoutes } from "./routes/event-locations.js";
import { failureRoutes } from "./routes/failures.js";
import { focusRoutes } from "./routes/focus.js";
import { invitationPublicRoutes } from "./routes/invitations.js";
import { mailboxRoutes } from "./routes/mailboxes.js";
import { messageInviteRoutes } from "./routes/message-invite.js";
import { messageRoutes } from "./routes/messages.js";
import { notificationActionRoutes } from "./routes/notification-actions.js";
import { placeRoutes } from "./routes/places.js";
import { presenceRoutes } from "./routes/presence.js";
import { pushRoutes } from "./routes/push.js";
import { remoteImageRoutes } from "./routes/remote-images.js";
import { searchRoutes } from "./routes/search.js";
import { authFeatureRoutes, securityRoutes } from "./routes/security.js";
import { securitySsoRoutes } from "./routes/security-sso.js";
import { sendRoutes } from "./routes/send.js";
import { senderBrandRoutes } from "./routes/sender-brands.js";
import {
  ICON_REFRESH_HEADER,
  senderIconRoutes,
} from "./routes/sender-icons.js";
import { serverInfoRoutes } from "./routes/server-info.js";
import {
  senderIconGravatarAllowed,
  settingsRoutes,
} from "./routes/settings.js";
import { signatureRoutes } from "./routes/signatures.js";
import { ssoRoutes } from "./routes/sso.js";
import { syncRoutes } from "./routes/sync.js";
import { unifiedRoutes } from "./routes/unified.js";
import { webhookRoutes } from "./routes/webhooks.js";
import { widgetRoutes } from "./routes/widgets.js";

export type AppOptions = {
  db: Database;
  auth: Auth;
  /** 新規登録を受け付ける設定の Better Auth。招待リンクからの登録にだけ使う。 */
  signUpAuth: Auth;
  /** 管理者用の Better Auth (一般の利用者とは別のアカウント)。 */
  adminAuth: AdminAuth;
  /** 管理者を作れる設定の Better Auth。初回セットアップにだけ使う。 */
  adminSignUpAuth: AdminAuth;
  /** 初回セットアップの合言葉。 */
  setupCode: SetupCode;
  hub: EventsHub;
  /** CORS を許可するオリジン (Web、Tauri、Capacitor)。 */
  allowedOrigins: string[];
  encryptionKey: Buffer;
  allowPrivateMailHosts: boolean;
  microsoft: RouteDeps["microsoft"];
  google: RouteDeps["google"];
  webPushPublicKey: string | null;
  fcmEnabled: boolean;
  /** Web の URL (メールのリンクから戻る先)。 */
  webOrigin: string;
  /** 利用者へメールを送る手段。null なら再設定とメールアドレスの変更は使えない。 */
  mailer: SystemMailer | null;
  /** 動いているサーバーの版。 */
  build: BuildInfo;
  /** サーバーとアプリの更新の方針 (deploy/.env の ORBIT_*)。 */
  updatePolicy: UpdatePolicy;
  /** アプリ本体の配布用のファイルの置き場 (APP_RELEASES_DIR)。null なら本体は配らない。 */
  appReleasesDir: string | null;
  /** 外から見た API の URL (API_PUBLIC_URL)。 */
  publicUrl: string;
  /** 差出人のアイコンの取得 (裏の先読みと共有する)。省略すると作る。 */
  senderIcons?: SenderIconService;
  /** 施設・住所の検索 (予定の場所の候補)。省略すると環境変数から作る。 */
  placeSearch?: PlaceSearchService;
  /** 予定の場所の地図の画像。省略すると環境変数から作る。 */
  mapTiles?: MapTileService;
};

/** ログの 1 行から、URL のクエリに入った合言葉の値を伏せる。 */
export function redactSecrets(message: string): string {
  return message.replace(
    /([?&](?:token|code|state|secret|password)=)[^&\s]+/gi,
    "$1***",
  );
}

/** 要求の本文の大きさの上限 (全体)。添付 1 件の上限 (25 MB) より少し大きくする。 */
const MAX_BODY_BYTES = 32 * 1024 * 1024;
/** ログイン前に呼べる受け口の本文の上限。 */
const MAX_PUBLIC_BODY_BYTES = 1024 * 1024;
/** ログイン前に呼べる受け口 (本文を受け取るもの)。 */
const PUBLIC_BODY_PATHS = [
  "/v1/auth/*",
  "/v1/sign-up",
  "/v1/invitations/*",
  "/v1/notification-actions/*",
  "/v1/webhooks/*",
  "/v1/admin/auth/*",
  "/v1/admin/setup/*",
];

export function createApp({
  db,
  auth,
  signUpAuth,
  adminAuth,
  adminSignUpAuth,
  setupCode,
  hub,
  allowedOrigins,
  encryptionKey,
  allowPrivateMailHosts,
  microsoft,
  google,
  webPushPublicKey,
  fcmEnabled,
  webOrigin,
  mailer,
  build,
  updatePolicy,
  appReleasesDir,
  senderIcons,
  placeSearch,
  mapTiles,
  publicUrl,
}: AppOptions) {
  const app = new Hono();

  // 合言葉 (招待、メールの確認、OAuth の code など) をログに残さない。
  app.use(logger((message) => console.log(redactSecrets(message))));
  app.use(
    cors({
      origin: allowedOrigins,
      credentials: true,
      allowHeaders: [
        "Content-Type",
        "Authorization",
        "X-Filename",
        AUTH_STATE_HEADER,
        ICON_REFRESH_HEADER,
      ],
      // ログイン時に Better Auth が返すセッショントークンと、2 段階認証・パスキーの
      // 途中の値 (lib/auth-state.ts) をブラウザから読めるようにする。
      exposeHeaders: [
        "set-auth-token",
        AUTH_STATE_HEADER,
        "X-Icon-Source",
        "X-Icon-Hash",
      ],
    }),
  );

  // 要求の本文の大きさの上限。上限が無いと、巨大な本文を送るだけでメモリを使い切らせられる。
  // 全体は添付 1 件 (25 MB) が通る大きさにし、ログイン前に呼べる受け口はずっと小さくする。
  const tooLarge = (c: Context) => c.json({ error: "payload_too_large" }, 413);
  app.use(bodyLimit({ maxSize: MAX_BODY_BYTES, onError: tooLarge }));
  const publicBodyLimit = bodyLimit({
    maxSize: MAX_PUBLIC_BODY_BYTES,
    onError: tooLarge,
  });
  for (const path of PUBLIC_BODY_PATHS) app.use(path, publicBodyLimit);

  app.get("/healthz", async (c) => {
    try {
      await db.execute(sql`select 1`);
      return c.json({ status: "ok" });
    } catch {
      return c.json({ status: "error", reason: "database" }, 503);
    }
  });

  const v1 = new Hono<AppEnv>();
  v1.get("/", (c) => c.json({ name: "mail-api", version: 1 }));
  // 版と更新の方針。ログイン前にも読めるようにする。
  v1.route(
    "/",
    serverInfoRoutes({
      build,
      policy: updatePolicy,
      releasesDir: appReleasesDir,
      publicUrl,
    }),
  );

  // ログイン、ログアウト、セッション取得は Better Auth が処理する。
  // メールアドレスの変更は、パスワードを確かめる /v1/security/email からだけ受け付ける。
  v1.all("/auth/change-email", (c) => c.json({ error: "not_found" }, 404));
  // 確認メールの送り直しは使っていない。ログインなしで他人のアドレスへ確認メールを送れてしまうので閉じる。
  v1.all("/auth/send-verification-email", (c) =>
    c.json({ error: "not_found" }, 404),
  );
  // ログインの方法 (パスワード、IdP の結び付け) を外すのは、最後の 1 つを残す /v1/security/sso からだけ。
  v1.all("/auth/unlink-account", (c) => c.json({ error: "not_found" }, 404));
  // アカウントの削除は、本人を確かめて添付ファイルなども片付ける /v1/security/delete-account からだけ。
  v1.all("/auth/delete-user", (c) => c.json({ error: "not_found" }, 404));
  v1.all("/auth/delete-user/*", (c) => c.json({ error: "not_found" }, 404));
  // IdP (SSO) でのログイン。Better Auth の受け口 (/auth/*) より先に登録する。
  const ssoClients = createSsoClientResolver({
    encryptionKey,
    allowHttp: allowPrivateMailHosts,
  });
  v1.route(
    "/auth/sso",
    ssoRoutes({ db, auth, encryptionKey, webOrigin, clients: ssoClients }),
  );
  // Better Auth が Cookie で持つ途中の値は、X-Auth-State ヘッダーで受け渡す。
  v1.on(["GET", "POST"], "/auth/*", async (c) => {
    // 管理者がパスワードでのログインを止めているときは、ログインと再設定を受け付けない。
    const path = new URL(c.req.url).pathname.slice("/v1/auth".length);
    if (isPasswordLoginPath(path) && !(await passwordLoginEnabled(db))) {
      return c.json(
        {
          code: "PASSWORD_LOGIN_DISABLED",
          message: "password login is disabled",
        },
        403,
      );
    }
    // 無効にされた利用者は、無効にする前に申し込んだメールアドレスの変更も完了させない。
    if (
      path === "/verify-email" &&
      (await verifyEmailForDisabledUser(db, c.req.query("token") ?? null))
    ) {
      return c.json(
        { code: "USER_DISABLED", message: "this user is disabled" },
        403,
      );
    }
    return withAuthStateHeader(
      await auth.handler(withAuthStateCookie(c.req.raw)),
    );
  });
  v1.route("/", authFeatureRoutes({ db, mailEnabled: mailer !== null }));

  // Microsoft Graph から直接呼ばれる。ログインの代わりに、通知に付く合言葉で確かめる。
  v1.route(
    "/",
    webhookRoutes({
      encryptionKey,
      notify: async (payload) => {
        await db.execute(
          sql`select pg_notify(${CHANNEL_GRAPH_PUSH}, ${JSON.stringify(payload)})`,
        );
      },
    }),
  );

  // カレンダーの変更通知。Google と Microsoft Graph から直接呼ばれるので、ログインは要らない
  // (送り主の確認は各受け口が行う)。メールの /webhooks/microsoft とは分ける。
  const notifyCalendarSync = async (payload: CalendarSyncNotification) => {
    await db.execute(
      sql`select pg_notify(${CHANNEL_CALENDAR_SYNC}, ${JSON.stringify(payload)})`,
    );
  };
  v1.route(
    GOOGLE_CALENDAR_WEBHOOK_PATH,
    googleCalendarWebhookRoutes({
      db,
      encryptionKey,
      notify: notifyCalendarSync,
    }),
  );
  v1.route(
    MICROSOFT_CALENDAR_WEBHOOK_PATH,
    microsoftCalendarWebhookRoutes({
      db,
      encryptionKey,
      notify: notifyCalendarSync,
    }),
  );

  // 通知のボタンから呼ばれる。ログインの代わりに、通知に付けた合言葉で確かめる。
  v1.route("/", notificationActionRoutes({ db, encryptionKey }));

  // 招待リンクを開いた人 (まだ利用者ではない) が呼ぶ。リンクの合言葉で確かめる。
  v1.route("/", invitationPublicRoutes({ db, signUpAuth }));

  // 管理画面 (/admin) の API。一般の利用者とは別のアカウント・セッションで、利用者のトークンでは通らない。
  v1.route(
    "/admin",
    adminRoutes({
      db,
      adminAuth,
      adminSignUpAuth,
      setupCode,
      webOrigin,
      encryptionKey,
      allowHttp: allowPrivateMailHosts,
      ssoClients,
    }),
  );

  const authed = new Hono<AppEnv>();
  authed.use(requireUser(auth));
  authed.get("/me", (c) => c.json({ user: c.var.user }));
  const deps = {
    db,
    encryptionKey,
    allowPrivateMailHosts,
    microsoft,
    google,
    webPushPublicKey,
    fcmEnabled,
  };
  // /accounts/:id より先に登録する。
  authed.route("/accounts/caldav", caldavAccountRoutes(deps));
  authed.route("/accounts", accountRoutes(deps));
  authed.route("/mailboxes", mailboxRoutes(deps));
  authed.route("/unified", unifiedRoutes(deps));
  authed.route("/settings", settingsRoutes(deps));
  // /security より先に登録する。
  authed.route(
    "/security/sso",
    securitySsoRoutes({
      db,
      auth,
      encryptionKey,
      webOrigin,
      clients: ssoClients,
    }),
  );
  authed.route(
    "/security",
    securityRoutes({
      db,
      auth,
      webOrigin,
      mailEnabled: mailer !== null,
      mailer,
    }),
  );
  authed.route("/signatures", signatureRoutes(deps));
  authed.route("/remote-images", remoteImageRoutes(deps));
  authed.route("/sender-brands", senderBrandRoutes(deps));
  authed.route("/contacts", contactRoutes(deps));
  // 反映されなかった変更 (/calendars/conflicts) は、/calendars/:id より先に登録する。
  authed.route("/calendars/conflicts", calendarConflictRoutes(deps));
  authed.route("/calendars/locations", eventLocationRoutes(deps));
  authed.route("/calendars", calendarRoutes(deps));
  authed.route("/focus", focusRoutes(deps));
  authed.route("/widgets", widgetRoutes(deps));
  {
    const photonConfig = loadPlaceSearchConfig(process.env);
    const photon = createPlaceSearch(photonConfig);
    // PLACE_SEARCH=off なら、API キーがあっても候補を出さない。
    const google = photonConfig.enabled
      ? loadGooglePlacesConfig(process.env)
      : null;
    // Google マップの埋め込みのキー。画面に見えるので、Places のキー (サーバーの IP で制限) とは分ける。
    const embedKey = photonConfig.enabled
      ? process.env.GOOGLE_MAPS_EMBED_API_KEY?.trim() || null
      : null;
    authed.route(
      "/places",
      placeRoutes({
        places: placeSearch ?? (google ? createGooglePlaces(google) : photon),
        geocoder: placeSearch ?? photon,
        tiles: mapTiles ?? createMapTiles(loadMapTileConfig(process.env)),
        picks: createPlacePickStore(db),
        embed: embedKey
          ? {
              apiKey: embedKey,
              googlePlaces: google ? createGooglePlaces(google) : null,
            }
          : null,
      }),
    );
  }
  authed.route("/attachments", attachmentRoutes({ db, hub }));
  authed.route("/push", pushRoutes(deps));
  authed.route("/presence", presenceRoutes(deps));
  authed.route("/drafts", draftRoutes(deps));
  authed.route(
    "/sender-icons",
    senderIconRoutes({
      allowGravatar: (userId) => senderIconGravatarAllowed(db, userId),
      cacheTag: iconCacheBuild(build) ?? "dev",
      icons:
        senderIcons ??
        createSenderIconService(db, defaultIconDeps(allowPrivateMailHosts)),
    }),
  );
  // /messages/:id より先に、送信 (/messages/send、/messages/outgoing) と
  // 反映の失敗 (/messages/failures) を登録する。
  authed.route("/messages", sendRoutes(deps));
  authed.route("/messages", failureRoutes(deps));
  // 検索 (/messages/search) も /messages/:id より先に登録する。
  authed.route("/messages", searchRoutes(deps));
  authed.route("/messages", messageInviteRoutes({ db, hub }));
  authed.route("/messages", messageRoutes({ db, hub }));
  authed.route(
    "/",
    syncRoutes({
      db,
      hub,
      stillSignedIn: async (headers) => {
        const session = await auth.api.getSession({
          headers: withoutCookies(headers),
        });
        const disabledAt = (
          session?.user as { disabledAt?: Date | null } | undefined
        )?.disabledAt;
        return session !== null && !disabledAt;
      },
    }),
  );
  v1.route("/", authed);

  app.route("/v1", v1);

  return app;
}
