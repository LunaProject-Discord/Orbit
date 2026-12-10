import {
  attachmentKey,
  attachmentsDir,
  FcmClient,
  graphWebhookBaseUrl,
  loadEncryptionKey,
  loadFcmConfig,
  loadGoogleOAuthConfig,
  loadMicrosoftOAuthConfig,
  loadWebPushConfig,
  notificationActionUrl,
  notificationEventActionUrl,
  type SendPayload,
  setActiveBrands,
  sweepAttachments,
  webhookPublicUrl,
} from "@orbit/core";
import {
  createDb,
  drafts,
  HOLIDAY_BATCH,
  loadImageFilterListUrls,
  loadSenderBrandLearning,
  loadSenderBrandListUrl,
  outbox,
  refreshDueHolidayCalendars,
  refreshDueImageFilterLists,
} from "@orbit/db";
import { and, eq, inArray } from "drizzle-orm";
import { AccountManager } from "./account-manager.js";
import {
  CalendarPushSender,
  calendarFcmTransport,
  calendarWebPushTransport,
} from "./calendar/calendar-push.js";
import { seedEventNoticeBaselines } from "./calendar/invite-notices.js";
import { CalendarSyncManager } from "./calendar/manager.js";
import { NotificationDispatcher } from "./calendar/notification-dispatcher.js";
import { ReminderIndexer } from "./calendar/reminder-indexer.js";
import {
  refreshDueSubscriptions,
  SUBSCRIPTION_BATCH,
} from "./calendar-subscriptions.js";
import { recordHolidayChanges } from "./changes.js";
import { buildChangesIndex } from "./changes-index.js";
import {
  combineSenders,
  DevicePushSender,
  PushSender,
  webPushTransport,
} from "./new-mail.js";
import { NotifiedMailDismisser } from "./notified-dismiss.js";
import { buildSearchIndex } from "./search-index.js";
import { failStaleImipSends } from "./send.js";
import { loadEffectiveBrands, syncSenderBrands } from "./sender-brands.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL が設定されていません。");
}
const encryptionKey = loadEncryptionKey(process.env.CREDENTIALS_ENCRYPTION_KEY);

const webPush = loadWebPushConfig(process.env);
// メール本文の外部の画像の判定に使うフィルタリングリスト (docs/remote-images.md)。
const imageFilterListUrls = loadImageFilterListUrls(process.env);
// なりすましの判定に使う組織の一覧の取得元 (docs/sender-auth.md)。
const senderBrandListUrl = loadSenderBrandListUrl(process.env);
// 届いたメール (BIMI のロゴの証明書で確かめた送信元) から、組織を自動で足すか。
const senderBrandLearning = loadSenderBrandLearning(process.env);
const fcm = loadFcmConfig(process.env);

// 通知のボタンを押したときの送り先 (API)。URL が分からなければ、ボタンを付けない。
const actionUrl = notificationActionUrl(process.env.API_PUBLIC_URL);
const pushActions = actionUrl ? { key: encryptionKey, url: actionUrl } : null;

const { db, pool } = createDb(databaseUrl);
// スマホアプリへの通知 (新着と、既読などで通知を消す知らせ) は同じ FCM の送り手を使う。
const fcmClient = fcm ? new FcmClient(fcm) : null;
const microsoftOAuth = loadMicrosoftOAuthConfig(process.env);
const googleOAuth = loadGoogleOAuthConfig(process.env);
const manager = new AccountManager(
  db,
  databaseUrl,
  encryptionKey,
  microsoftOAuth,
  // API が公開された HTTPS の URL で動いていれば、Microsoft Graph の変更通知を使う。
  // 通知だけ別のドメインで受ける場合は WEBHOOK_PUBLIC_URL (docs/deploy-oracle-cloud.md)。
  graphWebhookBaseUrl(webhookPublicUrl(process.env)),
  // 開発用のローカルサーバーを登録できる設定のときは、TLS の無い SMTP も許す。
  process.env.ALLOW_PRIVATE_MAIL_HOSTS === "true",
  googleOAuth,
  // 新着メールの通知。ブラウザーへは Web Push (VAPID の鍵が無ければ送らない)、
  // スマホアプリへは FCM (FCM_SERVICE_ACCOUNT が無ければ送らない)。
  combineSenders([
    webPush &&
      new PushSender(db, webPushTransport(webPush), console.warn, pushActions),
    fcmClient && new DevicePushSender(db, fcmClient, console.warn, pushActions),
  ]),
);
// 取り込みを始める前に、取得済みの組織の一覧を判定に入れる (無ければ組み込みの一覧のまま)。
try {
  setActiveBrands(
    (
      await loadEffectiveBrands(db, {
        url: senderBrandListUrl,
        learning: senderBrandLearning,
      })
    ).brands,
  );
} catch (error) {
  console.error("組織の一覧を読み込めませんでした。", error);
}
await manager.start();
// 既読・移動・削除になったメールの、スマホアプリの通知を消す。
const notifiedMailDismisser = fcmClient
  ? new NotifiedMailDismisser(db, databaseUrl, fcmClient)
  : null;
notifiedMailDismisser?.start();
// カレンダーの同期は、メールの同期とは別に、カレンダーを使うアカウントごとに動かす。
const calendarManager = new CalendarSyncManager(db, databaseUrl, {
  encryptionKey,
  google: googleOAuth,
  microsoft: microsoftOAuth,
  webhookBaseUrl: graphWebhookBaseUrl(webhookPublicUrl(process.env)),
  allowPrivateHosts: process.env.ALLOW_PRIVATE_MAIL_HOSTS === "true",
});
await calendarManager.start();
// 予定の通知 (段取り 9)。同期とは別に動かし、同期の失敗と切り離す。
// Indexer が changes を追って回と job を作り直し、Dispatcher が時刻の来たものを送る。
const eventActionUrl = notificationEventActionUrl(process.env.API_PUBLIC_URL);
const notificationDispatcher = new NotificationDispatcher(db, {
  push: new CalendarPushSender(db, {
    webPush: webPush ? calendarWebPushTransport(webPush) : null,
    fcm: fcm ? calendarFcmTransport(fcm) : null,
  }),
  rsvp: eventActionUrl ? { key: encryptionKey, url: eventActionUrl } : null,
  // Outlook の予定の 2 回目以降の通知は、相手側の通知の再通知で鳴らす。
  snooze: (request) => calendarManager.snoozeReminder(request),
});
const reminderIndexer = new ReminderIndexer(db, databaseUrl, {
  onIndexed: () => notificationDispatcher.wake(),
});
reminderIndexer.start();
notificationDispatcher.start();
// 導入前からある招待に「前に知らせた内容」の基準を入れる (最初の 1 回だけ。裏で動かす)。
void seedEventNoticeBaselines(db).catch((error) => {
  console.error("予定の通知の基準を作れませんでした。", error);
});
console.log(
  `同期ワーカーを起動しました (同期中のアカウント: ${manager.count} 件、カレンダー: ${calendarManager.count} 件)`,
);
if (!fcm) {
  console.log(
    "FCM_SERVICE_ACCOUNT が未設定のため、スマホアプリへの通知は送りません。",
  );
}
if (!webPush) {
  console.log(
    "VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY が未設定のため、Web Push の通知は送りません。",
  );
}

// 取り込み済みのメールの検索用の文字列と、検索の索引を裏で作る (そろっていれば確かめるだけ)。
let stopping = false;
void buildSearchIndex(pool, { stopped: () => stopping }).catch((error) => {
  console.error("検索の索引を作れませんでした。", error);
});
// 変更履歴 (changes) の削除の部分索引も、表を止めないよう裏で作る (あれば確かめるだけ)。
void buildChangesIndex(pool, { stopped: () => stopping }).catch((error) => {
  console.error("変更履歴の索引を作れませんでした。", error);
});

// 既読や移動などの操作とメールの送信 (送信待ちキュー) は、各アカウントの同期が処理する。

// 置き場の添付ファイルは、7 日たったら消す (送信用に受け取ったものも、受信メールから
// 取得した写しも)。受信メールの添付は、次に開いたときにメールサーバーから取得し直す。
// 下書きに付いているファイルは、下書きがある間は残す。
const ATTACHMENT_KEEP_MS = 7 * 24 * 60 * 60_000;
const sweep = async () => {
  try {
    const rows = await db
      .select({ userId: drafts.userId, attachments: drafts.attachments })
      .from(drafts);
    const keep = new Set(
      rows.flatMap((row) =>
        row.attachments.map((file) => attachmentKey(row.userId, file.id)),
      ),
    );
    // 送信待ち (予約送信を含む) と失敗したメールの添付も、送り直せるように残す。
    const sends = await db
      .select({ payload: outbox.payload })
      .from(outbox)
      .where(
        and(
          eq(outbox.kind, "send"),
          inArray(outbox.status, ["pending", "processing", "failed"]),
        ),
      );
    for (const { payload } of sends) {
      const { message } = payload as unknown as SendPayload;
      for (const file of message?.attachments ?? []) {
        if (file.storageKey) keep.add(file.storageKey);
      }
    }
    await sweepAttachments(
      attachmentsDir(),
      ATTACHMENT_KEEP_MS,
      Date.now(),
      keep,
    );
  } catch (error) {
    console.error("古い添付ファイルを消せませんでした。", error);
  }
};
void sweep();
const sweepTimer = setInterval(sweep, 60 * 60_000);

// 送信元のアカウントの同期が止まっていて (再ログイン待ちなど) 送れない招待メールは、
// 1 時間たったら失敗として利用者に知らせる (imip レビュー M8)。10 分ごとに確かめる。
const staleInvites = async () => {
  try {
    const count = await failStaleImipSends(db);
    if (count > 0)
      console.log(`送れていない招待メール ${count} 通を失敗にしました。`);
  } catch (error) {
    console.error("送れていない招待メールを確かめられませんでした。", error);
  }
};
void staleInvites();
const staleInviteTimer = setInterval(staleInvites, 10 * 60_000);

// ICS の購読を、カレンダーごとの間隔 (既定 1 時間) で取得し直す。1 分ごとに時期を確かめる。
let refreshing = false;
const refreshSubscriptions = async () => {
  if (refreshing || stopping) return;
  refreshing = true;
  try {
    // 一度に確かめる数を超えて溜まっていれば、続けて確かめる。
    while (!stopping) {
      const count = await refreshDueSubscriptions(db, {
        allowPrivate: process.env.ALLOW_PRIVATE_MAIL_HOSTS === "true",
      });
      if (count < SUBSCRIPTION_BATCH) break;
    }
  } catch (error) {
    console.error("カレンダーの購読を確かめられませんでした。", error);
  } finally {
    refreshing = false;
  }
};
void refreshSubscriptions();
const subscriptionTimer = setInterval(refreshSubscriptions, 60_000);

// 祝日のカレンダーを、Google の公開している祝日のカレンダーから 1 日 1 回取得し直す
// (取得できなければ前回の予定を残し、1 時間後にやり直す)。1 分ごとに時期を確かめる。
let refreshingHolidays = false;
const refreshHolidays = async () => {
  if (refreshingHolidays || stopping) return;
  refreshingHolidays = true;
  try {
    while (!stopping) {
      const count = await refreshDueHolidayCalendars(db, {
        record: recordHolidayChanges,
        allowPrivate: process.env.ALLOW_PRIVATE_MAIL_HOSTS === "true",
      });
      if (count < HOLIDAY_BATCH) break;
    }
  } catch (error) {
    console.error("祝日のカレンダーを確かめられませんでした。", error);
  } finally {
    refreshingHolidays = false;
  }
};
void refreshHolidays();
const holidayTimer = setInterval(refreshHolidays, 60_000);

// メール本文の外部の画像の判定に使うフィルタリングリスト (EasyPrivacy など) を 1 日 1 回取得して
// DB に置く (取得できなければ前回の内容を残し、1 時間後にやり直す)。1 分ごとに時期を確かめる。
// IMAGE_FILTER_LISTS を空にしたときも、外れたリストを DB から消すために呼ぶ。
let refreshingImageFilters = false;
const refreshImageFilters = async () => {
  if (refreshingImageFilters || stopping) return;
  refreshingImageFilters = true;
  try {
    await refreshDueImageFilterLists(db, { urls: imageFilterListUrls });
  } catch (error) {
    console.error("フィルタリングリストを確かめられませんでした。", error);
  } finally {
    refreshingImageFilters = false;
  }
};
void refreshImageFilters();
const imageFilterTimer = setInterval(refreshImageFilters, 60_000);

// なりすましの判定に使う組織の一覧を 1 日 1 回取得し、変わっていれば保存済みのメールの判定を直す
// (取得できなければ前回の一覧、一度も取得できていなければ組み込みの一覧を使う)。1 分ごとに時期を
// 確かめる。取得しない設定でも、サーバーの更新で組み込みの一覧が変わったときのために呼ぶ。
let syncingSenderBrands = false;
const refreshSenderBrands = async () => {
  if (syncingSenderBrands || stopping) return;
  syncingSenderBrands = true;
  try {
    await syncSenderBrands(db, {
      url: senderBrandListUrl,
      learning: senderBrandLearning,
      stopped: () => stopping,
    });
  } catch (error) {
    console.error("組織の一覧を確かめられませんでした。", error);
  } finally {
    syncingSenderBrands = false;
  }
};
void refreshSenderBrands();
const senderBrandTimer = setInterval(refreshSenderBrands, 60_000);

async function shutdown() {
  stopping = true;
  clearInterval(sweepTimer);
  clearInterval(staleInviteTimer);
  clearInterval(subscriptionTimer);
  clearInterval(holidayTimer);
  clearInterval(imageFilterTimer);
  clearInterval(senderBrandTimer);
  await notificationDispatcher.stop();
  await reminderIndexer.stop();
  await notifiedMailDismisser?.stop();
  await calendarManager.stop();
  await manager.stop();
  await pool.end();
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
