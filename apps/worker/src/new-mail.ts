import {
  CHANNEL_NEW_MAIL,
  type FcmClient,
  FcmError,
  isMobileUserAgent,
  type NewMailCandidate,
  type NewMailNotification,
  type PushActionSigner,
  readNotificationActions,
  signNotificationAction,
  toNewMailNotification,
  toPushMessages,
  type WebPushConfig,
} from "@orbit/core";
import {
  accounts,
  type Database,
  devices,
  notifiedMessages,
  pushSubscriptions,
  userSettings,
} from "@orbit/db";
import { and, eq, isNotNull, sql } from "drizzle-orm";
import { sendNotification, WebPushError } from "web-push";
import type { Tx } from "./changes.js";
import type { SyncAccount } from "./mailbox-store.js";
import { mobileQuietNow } from "./mobile-quiet.js";

/**
 * いまこの利用者のスマホへの通知を止めるか (デスクトップ版を使っている間)。
 * テストで差し替えられるように、送り手に渡す。
 */
export type MobileQuietCheck = (userId: string) => Promise<boolean>;

/**
 * 受信トレイに届いた新しいメールを知らせる。取り込みと同じトランザクションで呼ぶ
 * (NOTIFY はコミット時に届くので、通知を受けた側からメールが必ず見える)。
 * API サーバーが SSE で開いている画面へ、PushSender が Web Push で端末へ伝える。
 */
export async function announceNewMail(
  tx: Tx,
  account: SyncAccount,
  candidates: NewMailCandidate[],
) {
  if (candidates.length === 0) return;
  // 通知するかと、通知に出すアカウントの名前は、届いた時点の設定で決める。
  const [settings] = await tx
    .select({
      notify: accounts.notifyNewMail,
      displayName: accounts.displayName,
      email: accounts.email,
    })
    .from(accounts)
    .where(eq(accounts.id, account.id));
  if (settings && !settings.notify) return;
  const notification = toNewMailNotification(
    {
      ...account,
      name: settings?.displayName?.trim() || settings?.email,
    },
    candidates,
  );
  if (!notification) return;
  await tx.execute(
    sql`select pg_notify(${CHANNEL_NEW_MAIL}, ${JSON.stringify(notification)})`,
  );
}

export function parseNewMailNotification(
  payload: string | undefined,
): NewMailNotification | null {
  try {
    const value = JSON.parse(payload ?? "") as NewMailNotification;
    return typeof value?.userId === "string" &&
      typeof value.accountId === "string" &&
      Array.isArray(value.messages) &&
      typeof value.count === "number"
      ? value
      : null;
  } catch {
    return null;
  }
}

type Subscription = { endpoint: string; p256dh: string; auth: string };

/** 通知 1 件を送る。送り先が無効になっていたら statusCode 付きの例外を投げる。 */
export type PushTransport = (
  subscription: Subscription,
  body: string,
) => Promise<void>;

/** 届けられなかった通知をプッシュサービスが預かる時間 (端末がオフラインのとき)。 */
const TTL_SECONDS = 24 * 60 * 60;

export function webPushTransport(config: WebPushConfig): PushTransport {
  return async (subscription, body) => {
    await sendNotification(
      {
        endpoint: subscription.endpoint,
        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
      },
      body,
      {
        TTL: TTL_SECONDS,
        vapidDetails: {
          subject: config.subject,
          publicKey: config.publicKey,
          privateKey: config.privateKey,
        },
      },
    );
  };
}

function statusOf(error: unknown): number | null {
  if (error instanceof WebPushError) return error.statusCode;
  const status = (error as { statusCode?: unknown } | null)?.statusCode;
  return typeof status === "number" ? status : null;
}

/** 通知にボタンを付けるための設定。null なら、ボタンを付けない。 */
export type PushActionConfig = {
  /** 合言葉の計算に使う鍵 (API サーバーと同じもの)。 */
  key: Buffer;
  /** ボタンを押したときの送り先 (API の URL)。 */
  url: string;
} | null;

/**
 * 利用者が選んだボタンを読み、通知に付けるための材料を作る。
 * reply が true なら返信欄も出す (ボタンを選んでいなくても合言葉を付ける)。
 * Web Push の通知には返信欄を出せないので、返信欄はスマホアプリの通知だけ。
 */
async function actionSigner(
  db: Database,
  config: PushActionConfig | undefined,
  userId: string,
  reply = false,
): Promise<PushActionSigner | null> {
  if (!config) return null;
  const [row] = await db
    .select({ actions: userSettings.notificationActions })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  const actions = readNotificationActions(row?.actions);
  if (actions.length === 0 && !reply) return null;
  return {
    actions,
    reply,
    url: config.url,
    sign: (messageId) => signNotificationAction(config.key, userId, messageId),
  };
}

/** 新着メールを、利用者が通知を有効にした端末へ Web Push で送る。 */
export class PushSender {
  constructor(
    private readonly db: Database,
    private readonly transport: PushTransport,
    private readonly log: (message: string) => void = console.warn,
    private readonly actions: PushActionConfig = null,
    private readonly quiet: MobileQuietCheck = (userId) =>
      mobileQuietNow(db, userId),
  ) {}

  async deliver(notification: NewMailNotification): Promise<void> {
    const rows = await this.db
      .select({
        id: pushSubscriptions.id,
        endpoint: pushSubscriptions.endpoint,
        p256dh: pushSubscriptions.p256dh,
        auth: pushSubscriptions.auth,
        userAgent: pushSubscriptions.userAgent,
      })
      .from(pushSubscriptions)
      .where(
        and(
          eq(pushSubscriptions.userId, notification.userId),
          // メールの通知を受ける送り先だけ (予定の通知だけの端末を除く)。
          eq(pushSubscriptions.notifyMail, true),
        ),
      );
    if (rows.length === 0) return;
    // デスクトップ版を使っている間は、スマホのブラウザーへは送らない (パソコンのブラウザーには送る)。
    const subscriptions = rows.some((row) => isMobileUserAgent(row.userAgent))
      ? (await this.quiet(notification.userId))
        ? rows.filter((row) => !isMobileUserAgent(row.userAgent))
        : rows
      : rows;
    if (subscriptions.length === 0) return;
    const signer = await actionSigner(
      this.db,
      this.actions,
      notification.userId,
    );
    const bodies = toPushMessages(notification, signer).map((message) =>
      JSON.stringify(message),
    );
    await Promise.all(
      subscriptions.map(async (subscription) => {
        for (const body of bodies) {
          try {
            await this.transport(subscription, body);
          } catch (error) {
            const status = statusOf(error);
            if (status === 404 || status === 410) {
              // 端末側で通知が無効にされた、または期限が切れた。送り先を消す。
              await this.db
                .delete(pushSubscriptions)
                .where(eq(pushSubscriptions.id, subscription.id));
            } else {
              this.log(
                `新着メールの通知を送れませんでした (${status ?? "接続エラー"}): ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
            // 同じ送り先への残りは送らない。
            return;
          }
        }
      }),
    );
  }
}

/** 新着メールを、スマホアプリを入れた端末へ FCM で送る。 */
export class DevicePushSender {
  constructor(
    private readonly db: Database,
    private readonly fcm: Pick<FcmClient, "send">,
    private readonly log: (message: string) => void = console.warn,
    private readonly actions: PushActionConfig = null,
    private readonly quiet: MobileQuietCheck = (userId) =>
      mobileQuietNow(db, userId),
  ) {}

  async deliver(notification: NewMailNotification): Promise<void> {
    const targets = await this.db
      .select({ id: devices.id, pushToken: devices.pushToken })
      .from(devices)
      .where(
        and(
          eq(devices.userId, notification.userId),
          eq(devices.platform, "android"),
          eq(devices.notifyMail, true),
          isNotNull(devices.pushToken),
        ),
      );
    if (targets.length === 0) return;
    // デスクトップ版を使っている間は、スマホアプリへは送らない。
    if (await this.quiet(notification.userId)) return;
    // 受信専用のアカウント (送信サーバーが無い) のメールには、返信欄を付けない。
    const [sender] = await this.db
      .select({
        protocol: accounts.protocol,
        smtpHost: accounts.smtpHost,
      })
      .from(accounts)
      .where(eq(accounts.id, notification.accountId));
    const signer = await actionSigner(
      this.db,
      this.actions,
      notification.userId,
      !sender || sender.protocol === "graph" || sender.smtpHost !== null,
    );
    const messages = toPushMessages(notification, signer);
    // 1 通ずつ知らせたメールを覚えておく。既読・移動・削除になったら、NotifiedMailDismisser が
    // 端末の通知を消す。送る前に書くので、送った直後に読まれても取りこぼさない。
    await rememberNotified(
      this.db,
      notification.userId,
      messages.flatMap((message) =>
        message.messageId ? [message.messageId] : [],
      ),
    ).catch((error) =>
      this.log(
        `通知したメールを記録できませんでした: ${
          error instanceof Error ? error.message : String(error)
        }`,
      ),
    );
    await Promise.all(
      targets.map(async (target) => {
        if (!target.pushToken) return;
        for (const message of messages) {
          try {
            await this.fcm.send(target.pushToken, message);
          } catch (error) {
            if (error instanceof FcmError && error.tokenGone) {
              // アプリが削除された、または送り先が失効した。送り先を消す。
              await this.db.delete(devices).where(eq(devices.id, target.id));
            } else {
              this.log(
                `新着メールの通知をスマホアプリへ送れませんでした: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
            // 同じ端末への残りは送らない。
            return;
          }
        }
      }),
    );
  }
}

/** スマホアプリへ 1 通ずつ通知したメールを記録する (notified_messages)。 */
async function rememberNotified(
  db: Database,
  userId: string,
  messageIds: string[],
): Promise<void> {
  if (messageIds.length === 0) return;
  const now = new Date();
  await db
    .insert(notifiedMessages)
    .values(
      messageIds.map((messageId) => ({ userId, messageId, notifiedAt: now })),
    )
    .onConflictDoUpdate({
      target: [notifiedMessages.userId, notifiedMessages.messageId],
      set: { notifiedAt: now },
    });
}

/** 新着メールの知らせを端末へ届けるもの (Web Push、FCM)。 */
export type NewMailSender = {
  deliver(notification: NewMailNotification): Promise<void>;
};

/** 複数の届け方をまとめる。どれかが失敗しても、ほかは届ける。 */
export function combineSenders(
  senders: (NewMailSender | null | undefined | false)[],
): NewMailSender | null {
  const active = senders.filter((sender): sender is NewMailSender => !!sender);
  if (active.length === 0) return null;
  return {
    async deliver(notification) {
      const results = await Promise.allSettled(
        active.map((sender) => sender.deliver(notification)),
      );
      const failed = results.find((result) => result.status === "rejected");
      if (failed) throw (failed as PromiseRejectedResult).reason;
    },
  };
}
