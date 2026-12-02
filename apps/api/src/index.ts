import { serve } from "@hono/node-server";
import { createDb, loadSenderBrandLearning, recordSenderMark } from "@orbit/db";
import { createAdminAuth } from "./admin-auth.js";
import { createApp } from "./app.js";
import { createAuth } from "./auth.js";
import { loadEnv } from "./env.js";
import { SetupCode } from "./lib/admin-setup.js";
import { watchBimiPrefetch } from "./lib/bimi-prefetch.js";
import { EventsHub } from "./lib/events-hub.js";
import { watchSearchIndex } from "./lib/search-index.js";
import {
  createSenderIconService,
  defaultIconDeps,
  expireIconsOnNewBuild,
  iconCacheBuild,
} from "./lib/sender-icons.js";
import {
  createConsoleMailer,
  createGraphMailer,
  createSmtpMailer,
} from "./lib/system-mail.js";
import { countAdmins } from "./routes/admin.js";

const env = loadEnv();
const { db, pool } = createDb(env.databaseUrl);
const mailer =
  env.systemMail?.kind === "graph"
    ? createGraphMailer(env.systemMail.config)
    : env.systemMail?.kind === "smtp"
      ? createSmtpMailer(env.systemMail.config)
      : env.systemMail?.kind === "console"
        ? createConsoleMailer()
        : null;
if (!mailer) {
  console.warn(
    "SYSTEM_MAIL_GRAPH_SENDER も SYSTEM_MAIL_HOST も未設定のため、パスワードの再設定とメールアドレスの変更は使えません。",
  );
} else if (env.systemMail?.kind === "graph") {
  console.log(
    `利用者へのメールは Microsoft Graph で送ります (差出人: ${env.systemMail.config.sender})。`,
  );
} else if (env.systemMail?.kind === "smtp") {
  console.log(
    `利用者へのメールは SMTP で送ります (${env.systemMail.config.host}:${env.systemMail.config.port})。`,
  );
}
const authOptions = {
  db,
  secret: env.authSecret,
  baseURL: env.publicUrl,
  trustedOrigins: env.allowedOrigins,
  webOrigin: env.webOrigin,
  mailer,
  passkey: env.passkey,
};
const auth = createAuth(authOptions);
// 招待リンクからの登録にだけ使う。/v1/auth/* には出さないので、外から新規登録はできない。
const signUpAuth = createAuth({ ...authOptions, allowSignUp: true });
// 管理者は一般の利用者とは別のアカウント (admin-auth.ts)。作成はコマンドと初回セットアップだけ。
const adminAuthOptions = {
  db,
  secret: env.authSecret,
  baseURL: env.publicUrl,
  trustedOrigins: env.allowedOrigins,
  passkey: env.passkey,
};
const adminAuth = createAdminAuth(adminAuthOptions);
const adminSignUpAuth = createAdminAuth({
  ...adminAuthOptions,
  allowSignUp: true,
});
// 管理者がまだいなければ、初回セットアップの合言葉をログに出す。
const setupCode = new SetupCode();
try {
  if ((await countAdmins(db)) === 0) setupCode.ensure();
} catch (error) {
  console.error(
    "管理者の人数を確かめられませんでした:",
    error instanceof Error ? error.message : error,
  );
}
// デプロイしたら (版が変わったら)、差出人のアイコンを次に表示したときに取り直す。
try {
  if (await expireIconsOnNewBuild(db, iconCacheBuild(env.build))) {
    console.log("新しい版なので、差出人のアイコンを取り直します。");
  }
} catch (error) {
  console.error(
    "差出人のアイコンのキャッシュを更新できませんでした:",
    error instanceof Error ? error.message : error,
  );
}
const senderIcons = createSenderIconService(db, {
  ...defaultIconDeps(env.allowPrivateMailHosts),
  // BIMI のロゴの証明書で確かめた組織とドメインを記録する。worker が、なりすましの判定に使う
  // 組織を届いたメールから学ぶのに使う (docs/sender-auth.md。SENDER_BRAND_LEARNING=false で止める)。
  recordMark: loadSenderBrandLearning(process.env)
    ? (mark) => recordSenderMark(db, mark)
    : undefined,
});
const hub = new EventsHub(env.databaseUrl);
await hub.start();

const app = createApp({
  db,
  auth,
  signUpAuth,
  adminAuth,
  adminSignUpAuth,
  setupCode,
  hub,
  webOrigin: env.webOrigin,
  mailer,
  allowedOrigins: env.allowedOrigins,
  encryptionKey: env.encryptionKey,
  allowPrivateMailHosts: env.allowPrivateMailHosts,
  microsoft: env.microsoft,
  google: env.google,
  webPushPublicKey: env.webPushPublicKey,
  fcmEnabled: env.fcmEnabled,
  build: env.build,
  updatePolicy: env.updatePolicy,
  appReleasesDir: env.appReleasesDir,
  publicUrl: env.publicUrl,
  senderIcons,
});

// 検索の索引は同期ワーカーが裏で作る。できるまでは索引を使わずに探す。
const stopSearchIndexWatch = watchSearchIndex(db);
// 差出人が確かめられたメールの BIMI のロゴを裏で先に取りに行く (bimi-prefetch.ts)。
const stopBimiPrefetch = watchBimiPrefetch(db, senderIcons);

const server = serve({ fetch: app.fetch, port: env.port }, (info) => {
  console.log(`API サーバーを起動しました: http://localhost:${info.port}`);
});

async function shutdown() {
  server.close();
  stopSearchIndexWatch();
  stopBimiPrefetch();
  await hub.stop();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
