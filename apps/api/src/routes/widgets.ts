import { zValidator } from "@hono/zod-validator";
import { isAccountHolidaysCalendar } from "@orbit/core";
import { readDateFormats } from "@orbit/core/date-format";
import {
  accounts,
  CALENDAR_COLOR_CUSTOM,
  calendars,
  type Database,
  mailboxes,
  messageMailboxes,
  messages,
  type UnifiedFilters,
  type UnifiedScope,
  userSettings,
} from "@orbit/db";
import { and, asc, desc, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { AppEnv, RouteDeps } from "../context.js";
import { readDateFormat } from "../lib/settings.js";
import { isThreadHead, threadInMailbox } from "../lib/threads.js";
import {
  loadUnifiedFolder,
  unifiedHeads,
  unifiedUnreadCount,
} from "../lib/unified.js";
import { mergedKind, widgetCalendarColors } from "../lib/widget-colors.js";
import {
  describeWidgetSource,
  listWidgetSources,
  type WidgetSourceKey,
  widgetSourceKey,
} from "../lib/widget-sources.js";
import {
  eventsInRange,
  isAccountDefaultCalendar,
  rangeQuery,
} from "./calendars.js";

/**
 * ホーム画面のウィジェットに出す内容 (docs/android-app.md の「ウィジェット」)。
 * ウィジェットは画面を開かずに端末の側だけで描くので、表示に要るものだけを 1 回の応答にまとめる。
 * 日付と時刻は端末が書式 (dateFormat) に従って文字にする (「今日」などの言葉は日が変わると変わるため)。
 */

const mailQuery = z.object({
  limit: z.coerce.number().int().min(1).max(30).default(15),
  /** 出すフォルダ。省略すると、全アカウントの受信トレイ。 */
  source: widgetSourceKey.optional(),
});

/** 予定を一度に読む日数の上限。 */
const MAX_AGENDA_DAYS = 31;
/** 返す予定の数の上限 (端末が隠しているカレンダーの分も含む)。 */
const MAX_AGENDA_EVENTS = 200;
/** 本文の冒頭の長さの上限。1 行だけ出すので、これで足りる。 */
const MAX_SNIPPET = 120;

/** 利用者の日付と時刻の書式。listDate は、一覧で一昨日より前の日付に時刻も付けるか。 */
async function loadDateFormat(db: Database, userId: string) {
  const [row] = await db
    .select({ dateFormat: userSettings.dateFormat })
    .from(userSettings)
    .where(eq(userSettings.userId, userId));
  return {
    ...readDateFormats(row?.dateFormat),
    listDate: readDateFormat(row?.dateFormat)?.listDate ?? "auto",
  };
}

/** スター付きの一覧と同じ、ごみ箱と迷惑メールを除く全フォルダのスター付きのメール。 */
const STARRED = {
  scope: { all: true, roles: [], mailboxIds: [] },
  filters: {
    version: 2,
    root: {
      type: "group",
      match: "all",
      children: [{ type: "flag", flag: "flagged", negate: false }],
    },
  },
} satisfies { scope: UnifiedScope; filters: UnifiedFilters };

const mailColumns = {
  id: messages.id,
  subject: messages.subject,
  from: messages.from,
  to: messages.to,
  snippet: messages.snippet,
  receivedAt: messages.receivedAt,
  role: mailboxes.specialUse,
};

/** フォルダの未読数と、会話ごとに 1 件の新しいメール。 */
async function loadMail(
  db: Database,
  userId: string,
  source: WidgetSourceKey,
  limit: number,
) {
  if (source.kind === "starred" || source.kind === "unified") {
    const folder =
      source.kind === "starred"
        ? STARRED
        : await loadUnifiedFolder(db, userId, source.id);
    if (!folder) return { unreadCount: 0, rows: [] };
    const [unreadCount, rows] = await Promise.all([
      unifiedUnreadCount(db, userId, folder),
      db
        .select({ ...mailColumns, seen: sql<boolean>`heads.t_seen` })
        .from(messages)
        .innerJoin(unifiedHeads(userId, folder), sql`heads.id = ${messages.id}`)
        .innerJoin(mailboxes, sql`${mailboxes.id} = heads.mailbox_id`)
        .where(sql`heads.rn = 1`)
        .orderBy(desc(messages.receivedAt), desc(messages.id))
        .limit(limit),
    ]);
    return { unreadCount, rows };
  }
  const shown = and(
    eq(accounts.userId, userId),
    source.kind === "mailbox"
      ? eq(mailboxes.id, source.id)
      : eq(mailboxes.specialUse, "inbox"),
  );
  const [[unread], rows] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)::int` })
      .from(messageMailboxes)
      .innerJoin(mailboxes, eq(mailboxes.id, messageMailboxes.mailboxId))
      .innerJoin(accounts, eq(accounts.id, mailboxes.accountId))
      .innerJoin(messages, eq(messages.id, messageMailboxes.messageId))
      .where(and(shown, eq(messages.seen, false))),
    db
      .select({ ...mailColumns, thread: threadInMailbox })
      .from(messages)
      .innerJoin(messageMailboxes, eq(messageMailboxes.messageId, messages.id))
      .innerJoin(mailboxes, eq(mailboxes.id, messageMailboxes.mailboxId))
      .innerJoin(accounts, eq(accounts.id, messages.accountId))
      .where(and(shown, isThreadHead))
      .orderBy(desc(messages.receivedAt), desc(messages.id))
      .limit(limit),
  ]);
  return {
    unreadCount: unread?.count ?? 0,
    rows: rows.map(({ thread, ...row }) => ({ ...row, seen: thread.seen })),
  };
}

/** 端末が読みやすいよう、時刻の書き方を 1 つ (ミリ秒付きの UTC) にそろえる。 */
const isoTime = (value: string | null) =>
  value === null ? null : new Date(value).toISOString();

/** 会議の URL。端末がそのまま開くので、Web のリンク (http / https) だけを渡す。 */
const webUrl = (value: string | null) =>
  value !== null && /^https?:\/\/\S+$/i.test(value) ? value : null;

export function widgetRoutes({ db }: Pick<RouteDeps, "db">) {
  const app = new Hono<AppEnv>();

  /**
   * 未読数と、新しいメール (会話ごとに 1 件)。source を省くと、全アカウントの受信トレイ。
   * source を渡したときだけ、見出しと開く画面 (source) を添える。端末は、これが無ければ
   * 「フォルダを選ぶ機能の無い古いサーバー」と見分ける。
   */
  app.get("/mail", zValidator("query", mailQuery), async (c) => {
    const { limit, source } = c.req.valid("query");
    const userId = c.var.user.id;
    const described = source
      ? await describeWidgetSource(db, userId, source)
      : undefined;
    if (described === null) return c.json({ error: "source_not_found" }, 404);
    const [dateFormat, { unreadCount, rows }] = await Promise.all([
      loadDateFormat(db, userId),
      loadMail(db, userId, source ?? { kind: "inbox" }, limit),
    ]);
    return c.json({
      ...(source && described
        ? { source: { key: c.req.query("source"), ...described } }
        : {}),
      unreadCount,
      messages: rows.map((row) => {
        // 送信済みでは、画面の一覧と同じく宛先を出す。
        const person = (row.role === "sent" ? row.to : row.from)[0];
        return {
          id: row.id,
          from: person?.name?.trim() || person?.address || "",
          subject: row.subject,
          snippet: (row.snippet ?? "").slice(0, MAX_SNIPPET),
          receivedAt: row.receivedAt,
          // 一覧と同じく、会話のうちこのフォルダにある分がすべて既読なら既読。
          seen: row.seen,
        };
      }),
      dateFormat,
    });
  });

  /** 「メール」のウィジェットに出せるフォルダ (選ぶ画面に、この順で並べる)。 */
  app.get("/mail/sources", async (c) =>
    c.json({ groups: await listWidgetSources(db, c.var.user.id) }),
  );

  /**
   * 期間内の予定 (始まる順)。自分が不参加と返事をした予定は除く。
   * 隠しているカレンダーは端末ごとに違うので除かず、visible (端末で切り替えていないときの値) を添える。
   */
  app.get("/agenda", zValidator("query", rangeQuery), async (c) => {
    const range = c.req.valid("query");
    const userId = c.var.user.id;
    if (range.to <= range.from) return c.json({ error: "invalid_range" }, 400);
    const days =
      (Date.parse(`${range.to}T00:00:00Z`) -
        Date.parse(`${range.from}T00:00:00Z`)) /
      86_400_000;
    if (days > MAX_AGENDA_DAYS) {
      return c.json({ error: "range_too_long" }, 400);
    }
    const [dateFormat, calendarRows, accountRows, found] = await Promise.all([
      loadDateFormat(db, userId),
      db
        .select()
        .from(calendars)
        .where(eq(calendars.userId, userId))
        .orderBy(
          sql`${calendars.sortOrder} asc nulls last`,
          asc(calendars.createdAt),
          asc(calendars.id),
        ),
      db
        .select({ id: accounts.id, color: accounts.color })
        .from(accounts)
        .where(eq(accounts.userId, userId))
        .orderBy(asc(accounts.createdAt), asc(accounts.id)),
      eventsInRange(db, userId, range),
    ]);
    // 国や地域の分かるアカウントの祝日は、画面と同じく Orbit の祝日で出すので除く。
    const shown = calendarRows.filter((row) => !isAccountHolidaysCalendar(row));
    const colors = widgetCalendarColors(
      shown.map((row) => ({
        id: row.id,
        accountId: row.accountId,
        source: row.source,
        color: row.color,
        colorCustom: row.providerState?.[CALENDAR_COLOR_CUSTOM] === true,
        accountDefault: isAccountDefaultCalendar(row),
      })),
      accountRows,
    );
    const calendarById = new Map(shown.map((row) => [row.id, row]));
    const eventById = new Map(found.events.map((event) => [event.id, event]));

    const items = found.occurrences.flatMap((occurrence) => {
      const event = eventById.get(occurrence.eventId);
      const calendar = event && calendarById.get(event.calendarId);
      if (!event || !calendar) return [];
      const declined = event.attendees.some(
        (attendee) => attendee.self && attendee.status === "declined",
      );
      if (declined) return [];
      return [
        {
          eventId: occurrence.eventId,
          recurrenceId: occurrence.recurrenceId,
          calendarId: calendar.id,
          title: event.summary?.trim() ?? "",
          location: event.location?.trim() ?? "",
          conferenceUrl: webUrl(event.conferenceUrl),
          allDay: occurrence.allDay,
          startAt: isoTime(occurrence.startAt),
          endAt: isoTime(occurrence.endAt),
          startDate: occurrence.startDate,
          endDate: occurrence.endDate,
          color: colors.get(calendar.id) as string,
          visible: calendar.visible,
          /** 誕生日・祝日。同じ日に同じ名前のものは、端末が 1 つにまとめる。 */
          merged: mergedKind(calendar),
        },
      ];
    });
    const startOf = (item: (typeof items)[number]) =>
      item.startAt ?? `${item.startDate}T00:00:00.000Z`;
    items.sort(
      (a, b) =>
        Date.parse(startOf(a)) - Date.parse(startOf(b)) ||
        a.title.localeCompare(b.title, "ja"),
    );
    return c.json({ events: items.slice(0, MAX_AGENDA_EVENTS), dateFormat });
  });

  return app;
}
