import {
  CHANNEL_CHANGES,
  type FcmClient,
  FcmError,
  MAX_DISMISS_IDS,
  toFcmDismissData,
} from "@orbit/core";
import { type Database, devices, notifiedMessages } from "@orbit/db";
import { and, eq, inArray, isNotNull, lt, sql } from "drizzle-orm";
import pg from "pg";

/**
 * スマホアプリ (Android) の新着メールの通知を、メールが既読・移動・削除になったら消す。
 * デスクトップ版は画面が動き続けているので自分で消せる (lib/notifications.ts) が、スマホは
 * アプリを閉じていると画面が動かないので、サーバーから FCM で「通知を消す」知らせを送る。
 *
 * DevicePushSender が 1 通ずつ通知したメールを notified_messages に記録し、ここでは
 * 変更の知らせ (CHANNEL_CHANGES) を受けるたびに、その利用者の記録を確かめる。
 * 受信トレイから無くなった・既読になった・消えたメールがあれば、端末へ知らせて記録を消す。
 */

/** 変更の知らせが続けて届いたとき、まとめて確かめるまで待つ時間。 */
export const DISMISS_DEBOUNCE_MS = 1_500;
/**
 * 記録を残しておく期間。これより古い通知は、消す知らせを送らずに記録だけ捨てる
 * (FCM が預かるのは 1 日までで、端末の通知もそのころには片付けられていることが多い)。
 */
export const NOTIFIED_TTL_MS = 3 * 24 * 60 * 60_000;
/** 消す知らせを FCM が預かる時間 (端末がオフラインのとき)。 */
const DISMISS_TTL_SECONDS = 24 * 60 * 60;

/** 「通知を消す」知らせを端末 1 台へ送る。 */
export type DismissTransport = Pick<FcmClient, "sendData">;

/**
 * 利用者の記録のうち、通知を消してよいメール (受信トレイに無い・既読・消えた)。
 * 新着の通知は受信トレイに届いたメールにだけ出すので、受信トレイから移ったら消す。
 */
export async function dismissibleMessageIds(
  db: Database,
  userId: string,
): Promise<string[]> {
  const result = await db.execute<{ message_id: string }>(sql`
    select n.message_id
    from notified_messages n
    left join messages m on m.id = n.message_id
    where n.user_id = ${userId}
      and (
        m.id is null
        or m.seen
        or not exists (
          select 1
          from message_mailboxes mm
          join mailboxes mb on mb.id = mm.mailbox_id
          where mm.message_id = n.message_id and mb.special_use = 'inbox'
        )
      )
  `);
  return result.rows.map((row) => row.message_id);
}

export class NotifiedMailDismisser {
  private listener: pg.Client | null = null;
  private stopped = false;
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  private running: Promise<void> = Promise.resolve();

  constructor(
    private readonly db: Database,
    private readonly connectionString: string | null,
    private readonly transport: DismissTransport,
    private readonly log: (message: string) => void = console.warn,
    private readonly now: () => number = Date.now,
  ) {}

  start(): void {
    this.listen();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const timer of this.timers.values()) clearTimeout(timer);
    this.timers.clear();
    const client = this.listener;
    this.listener = null;
    await client?.end().catch(() => {});
    await this.running;
  }

  /** 変更の知らせを受けた利用者を、少し待ってから確かめる (続けて届いた分はまとめる)。 */
  request(userId: string): void {
    if (this.stopped || this.timers.has(userId)) return;
    this.timers.set(
      userId,
      setTimeout(() => {
        this.timers.delete(userId);
        this.enqueue(() => this.checkUser(userId));
      }, DISMISS_DEBOUNCE_MS),
    );
  }

  private enqueue(task: () => Promise<void>): void {
    this.running = this.running.then(task).catch((error) => {
      this.log(
        `通知を消す処理に失敗しました: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    });
  }

  /** 利用者の記録を確かめ、消してよい通知があれば端末へ知らせる。 */
  async checkUser(userId: string): Promise<void> {
    const ids = await dismissibleMessageIds(this.db, userId);
    if (ids.length === 0) return;
    const targets = await this.db
      .select({ id: devices.id, pushToken: devices.pushToken })
      .from(devices)
      .where(
        and(
          eq(devices.userId, userId),
          eq(devices.platform, "android"),
          eq(devices.notifyMail, true),
          isNotNull(devices.pushToken),
        ),
      );
    for (let index = 0; index < ids.length; index += MAX_DISMISS_IDS) {
      const chunk = ids.slice(index, index + MAX_DISMISS_IDS);
      const data = toFcmDismissData(chunk);
      await Promise.all(
        targets.map(async (target) => {
          if (!target.pushToken) return;
          try {
            await this.transport.sendData(
              target.pushToken,
              data,
              DISMISS_TTL_SECONDS,
            );
          } catch (error) {
            if (error instanceof FcmError && error.tokenGone) {
              await this.db.delete(devices).where(eq(devices.id, target.id));
            } else {
              this.log(
                `通知を消す知らせをスマホアプリへ送れませんでした: ${
                  error instanceof Error ? error.message : String(error)
                }`,
              );
            }
          }
        }),
      );
      // 送れなかった端末があっても記録は消す (FCM が預かるので、何度も送り直さない)。
      await this.db
        .delete(notifiedMessages)
        .where(
          and(
            eq(notifiedMessages.userId, userId),
            inArray(notifiedMessages.messageId, chunk),
          ),
        );
    }
  }

  /** 古い記録を捨て、記録のある利用者をすべて確かめる (起動時と、接続し直したとき)。 */
  async sweep(): Promise<void> {
    await this.db
      .delete(notifiedMessages)
      .where(
        lt(notifiedMessages.notifiedAt, new Date(this.now() - NOTIFIED_TTL_MS)),
      );
    const users = await this.db
      .selectDistinct({ userId: notifiedMessages.userId })
      .from(notifiedMessages);
    for (const { userId } of users) {
      if (this.stopped) return;
      await this.checkUser(userId);
    }
  }

  private listen() {
    if (this.stopped || !this.connectionString) return;
    const client = new pg.Client({ connectionString: this.connectionString });
    const retry = () => {
      if (this.listener !== client) return;
      this.listener = null;
      client.end().catch(() => {});
      setTimeout(() => this.listen(), 3_000);
    };
    this.listener = client;
    client.on("notification", (message) => {
      if (message.channel !== CHANNEL_CHANGES) return;
      const userId = parseChangeUserId(message.payload);
      if (userId) this.request(userId);
    });
    client.on("error", retry);
    client.on("end", retry);
    client
      .connect()
      .then(() => client.query(`LISTEN ${CHANNEL_CHANGES}`))
      // つながっていない間の変更を取りこぼさないよう、つながるたびに全体を確かめる。
      .then(() => this.enqueue(() => this.sweep()))
      .catch(retry);
  }
}

/** CHANNEL_CHANGES の payload から利用者の ID を取り出す。形が違えば null。 */
export function parseChangeUserId(payload: string | undefined): string | null {
  try {
    const value = JSON.parse(payload ?? "") as { userId?: unknown };
    return typeof value?.userId === "string" ? value.userId : null;
  } catch {
    return null;
  }
}
