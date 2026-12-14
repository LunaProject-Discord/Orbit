import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "@/lib/api";
import {
  OfflineCalendarClient,
  OfflineUnavailableError,
} from "@/lib/calendar/offline/client";
import {
  CALENDAR_ID,
  calendar,
  event,
  FakeCalendarServer,
  persistentStore,
} from "@/lib/calendar/offline/test-support";
import { MemoryStore } from "@/lib/offline/store";

const RANGE = { from: "2026-03-01", to: "2026-04-01", timeZone: "Asia/Tokyo" };
const E1 = "00000000-0000-4000-8000-000000000e01";

async function setup(
  server = new FakeCalendarServer(),
  store = persistentStore(),
  online = () => true,
) {
  const client = await OfflineCalendarClient.open({
    userId: "u1",
    store,
    api: server.api(),
    isOnline: online,
    retryMs: 1_000,
  });
  return { client, server, store };
}

/** 画面が開いたことにして、初回の同期を終える。 */
async function activate(client: OfflineCalendarClient) {
  const unsubscribe = client.subscribe(() => {});
  await vi.advanceTimersByTimeAsync(0);
  await client.pull();
  await client.flush();
  return unsubscribe;
}

const summaries = (client: OfflineCalendarClient) =>
  client
    .range(RANGE)
    ?.occurrences.map(
      (o) =>
        client.range(RANGE)?.events.find((e) => e.id === o.eventId)?.summary,
    );

describe("OfflineCalendarClient", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("初回は表示中の期間を先に取り、裏で全件を同期する", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    expect(client.range(RANGE)).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(summaries(client)).toEqual(["定例"]);
    expect(server.calls).toContain("events");
    await activate(client);
    expect(client.calendars()?.map((c) => c.id)).toEqual([CALENDAR_ID]);
    // 同期を終えた後は、サーバーに聞かずに端末で展開する。
    server.calls.length = 0;
    expect(
      client.range({ ...RANGE, from: "2026-02-01", to: "2026-03-01" }),
    ).toEqual({ events: [], occurrences: [] });
    expect(server.calls).toEqual([]);
  });

  it("オフラインで作った予定はすぐ出て、届くようになったら送る", async () => {
    const { client, server } = await setup();
    await activate(client);
    server.online = false;
    const listener = vi.fn();
    client.subscribe(listener);
    const id = client.createEvent({
      calendarId: CALENDAR_ID,
      summary: "オフラインで作成",
      time: {
        allDay: false,
        startAt: "2026-03-03T01:00:00Z",
        endAt: "2026-03-03T02:00:00Z",
        startTimeZone: "Asia/Tokyo",
      },
    });
    expect(listener).toHaveBeenCalled();
    expect(summaries(client)).toEqual(["オフラインで作成"]);
    expect(client.pendingFor(id)).toHaveLength(1);
    client.updateEvent(id, { location: "会議室" });
    // 未送信の作成にまとめられる。
    expect(client.queue()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(0);

    server.online = true;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.queue()).toEqual([]);
    expect(server.events.get(id)).toMatchObject({
      summary: "オフラインで作成",
      location: "会議室",
    });
    // 作った時刻 (changedAt) と送った時刻 (clientNow) を添える。
    expect(server.bodies.at(-1)).toMatchObject({
      id,
      changedAt: expect.any(String),
      clientNow: expect.any(Date),
    });
    expect(summaries(client)).toEqual(["オフラインで作成"]);
  });

  it("保存先が残らない環境では、オフライン中の変更を預からない", async () => {
    const { client } = await setup(
      new FakeCalendarServer(),
      new MemoryStore(),
      () => false,
    );
    expect(() =>
      client.updateCalendar(CALENDAR_ID, { visible: false }),
    ).toThrow(OfflineUnavailableError);
  });

  it("rejected の項目は「反映されなかった変更」に控え、戻せる", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    await activate(client);
    server.rejectFields.add("summary");
    client.updateEvent(E1, { summary: "自分の題名", location: "会議室" });
    await client.flush();
    expect(server.events.get(E1)).toMatchObject({
      summary: "定例",
      location: "会議室",
    });
    const [notice] = client.conflicts();
    expect(notice).toMatchObject({
      source: "local",
      kind: "rejected",
      fields: ["summary"],
      lost: { summary: "自分の題名" },
      kept: { summary: "定例" },
      actions: ["restore", "dismiss"],
    });
    server.rejectFields.clear();
    await client.resolveConflict(notice?.id ?? "", "restore");
    await client.flush();
    expect(server.events.get(E1)?.summary).toBe("自分の題名");
    expect(client.conflicts()).toEqual([]);
  });

  it("削除の後にほかの端末で変更されていたら (changed_since)、削除を取り下げて知らせる", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    await activate(client);
    server.changedSince.add(E1);
    client.deleteEvent(E1);
    expect(summaries(client)).toEqual([]);
    await client.flush();
    expect(summaries(client)).toEqual(["定例"]);
    const [notice] = client.conflicts();
    expect(notice).toMatchObject({
      kind: "delete_cancelled",
      actions: ["delete", "dismiss"],
    });
    // 「やはり削除」は、いまの時刻で送り直す。
    server.changedSince.clear();
    await client.resolveConflict(notice?.id ?? "", "delete");
    await client.flush();
    expect(server.events.has(E1)).toBe(false);
    expect(summaries(client)).toEqual([]);
  });

  it("ほかの端末で削除された予定への変更は error にし、新しい ID で復元できる", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    await activate(client);
    server.online = false;
    client.updateEvent(E1, { summary: "変更" });
    client.updateEvent(E1, { location: "会議室" });
    await vi.advanceTimersByTimeAsync(0);
    server.remove(E1);
    server.online = true;
    await vi.advanceTimersByTimeAsync(1_000);
    const [op] = client.queue();
    expect(op).toMatchObject({ state: "error", error: "deleted_elsewhere" });
    const [notice] = client.conflicts();
    expect(notice).toMatchObject({
      kind: "deleted_elsewhere",
      opId: op?.id,
      snapshot: { summary: "変更", location: "会議室" },
    });
    await client.resolveConflict(notice?.id ?? "", "restore");
    await client.flush();
    expect(client.queue()).toEqual([]);
    const restored = [...server.events.values()];
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ summary: "変更", location: "会議室" });
    expect(restored[0]?.id).not.toBe(E1);
  });

  it("error の操作と同じ予定への後続は待たせ、破棄すると送る", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    server.addEvent(event({ id: "e2", summary: "別" }));
    const api = server.api();
    let fail = true;
    // 1 回目の変更だけ断られる。
    const client = await OfflineCalendarClient.open({
      userId: "u1",
      store: persistentStore(),
      api: {
        ...api,
        updateEvent: async (...args) => {
          if (fail) {
            fail = false;
            throw new ApiError(409, "read_only", { error: "read_only" });
          }
          return api.updateEvent(...args);
        },
      },
      retryMs: 1_000,
    });
    await activate(client);
    client.updateEvent(E1, { summary: "1" });
    await client.flush();
    client.deleteEvent(E1);
    client.updateEvent("e2", { summary: "2" });
    await client.flush();
    expect(client.queue().map((o) => [o.kind, o.state])).toEqual([
      ["update", "error"],
      ["delete", "pending"],
    ]);
    expect(server.events.get("e2")?.summary).toBe("2");
    expect(client.conflicts()).toMatchObject([
      { kind: "failed", reason: "read_only", actions: ["retry", "dismiss"] },
    ]);
    client.discard(client.queue()[0]?.id ?? "");
    await client.flush();
    expect(client.queue()).toEqual([]);
    expect(server.events.has(E1)).toBe(false);
    expect(client.conflicts()).toEqual([]);
    client.close();
  });

  it("同期が止まったカレンダーの操作は blocked にし、カレンダーが変わったらやり直す", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    await activate(client);
    server.stopped.add(CALENDAR_ID);
    client.updateEvent(E1, { summary: "変更" });
    await client.flush();
    expect(client.queue()[0]).toMatchObject({
      state: "blocked",
      error: "calendar_sync_stopped",
    });
    // 表示は送信待ちのまま。
    expect(summaries(client)).toEqual(["変更"]);
    server.stopped.clear();
    server.addCalendar({
      ...calendar(),
      lastError: null,
      updatedAt: "2026-02-01T00:00:00.000Z",
    });
    await client.pull();
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();
    expect(client.queue()).toEqual([]);
    expect(server.events.get(E1)?.summary).toBe("変更");
  });

  it("この回だけ変更・削除をオフラインで行い、後で送る", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(
      event({ id: "m1", rrule: "FREQ=WEEKLY;COUNT=3", summary: "週次" }),
    );
    const { client } = await setup(server);
    await activate(client);
    server.online = false;
    client.updateOccurrence("m1", "2026-03-09T01:00:00.000Z", {
      summary: "この回だけ",
    });
    client.deleteOccurrence("m1", "2026-03-16T01:00:00Z");
    expect(summaries(client)).toEqual(["週次", "この回だけ"]);
    // 仮の例外への変更は、回の変更としてまとめる。
    const provisional = client
      .range(RANGE)
      ?.events.find((e) => e.summary === "この回だけ");
    client.updateEvent(provisional?.id ?? "", { location: "会議室" });
    expect(client.queue().map((o) => o.kind)).toEqual([
      "occurrence_update",
      "occurrence_delete",
    ]);
    expect(client.pendingFor(provisional?.id ?? "")).toHaveLength(1);
    server.online = true;
    client.retryNow();
    await client.flush();
    expect(client.queue()).toEqual([]);
    await client.pull();
    const range = client.range(RANGE);
    expect(
      range?.occurrences.map((o) => [
        o.recurrenceId,
        range.events.find((e) => e.id === o.eventId)?.location ?? null,
      ]),
    ).toEqual([
      ["2026-03-02T01:00:00Z", null],
      ["2026-03-09T01:00:00Z", "会議室"],
    ]);
  });

  it("回の変更で、その回が規則から無くなっていたら error にし、単発の予定として作れる", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(
      event({ id: "m1", rrule: "FREQ=WEEKLY;COUNT=3", summary: "週次" }),
    );
    const { client } = await setup(server);
    await activate(client);
    server.invalidOccurrences.add("2026-03-09T01:00:00Z");
    client.updateOccurrence("m1", "2026-03-09T01:00:00Z", {
      summary: "この回だけ",
    });
    await client.flush();
    const [notice] = client.conflicts();
    expect(notice).toMatchObject({ kind: "occurrence_gone" });
    await client.resolveConflict(notice?.id ?? "", "restore");
    await client.flush();
    const single = [...server.events.values()].find(
      (e) => e.summary === "この回だけ",
    );
    expect(single).toMatchObject({
      parentId: null,
      rrule: null,
      startAt: "2026-03-09T01:00:00.000Z",
    });
  });

  it("送信待ちは開き直しても残り、続きから送る", async () => {
    const store = persistentStore();
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    const first = await setup(server, store);
    await activate(first.client);
    server.online = false;
    first.client.updateEvent(E1, { summary: "変更" });
    await vi.advanceTimersByTimeAsync(0);
    first.client.close();

    server.online = true;
    const second = await setup(server, store);
    expect(second.client.queue()).toHaveLength(1);
    await second.client.flush();
    expect(server.events.get(E1)?.summary).toBe("変更");
    second.client.close();
  });

  it("サーバーに届かないときは、端末の控えから探す", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1, summary: "歯医者" }));
    const { client } = await setup(server);
    await activate(client);
    server.online = false;
    expect((await client.search("歯医者")).map((e) => e.id)).toEqual([E1]);
  });

  it("検索にタイムゾーンを添え、届かないときは控えのカレンダー名でも同じ書き方で探す", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1, summary: "歯医者", location: "駅前" }));
    const { client } = await setup(server);
    await activate(client);
    await client.search("歯医者", undefined, "Asia/Tokyo");
    expect(server.lastSearchTimeZone).toBe("Asia/Tokyo");
    server.online = false;
    const find = async (q: string) =>
      (await client.search(q, undefined, "Asia/Tokyo")).map((e) => e.id);
    expect(await find("calendar:予定 has:location")).toEqual([E1]);
    expect(await find("title:駅前")).toEqual([]);
    expect(await find("during:2026-03")).toEqual([E1]);
  });

  it("サーバーの競合の記録を取り込み、自分の値に戻せる", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1, location: "相手側の場所" }));
    server.conflicts = [
      {
        id: "k1",
        calendarId: CALENDAR_ID,
        eventId: E1,
        kind: "field_lost",
        fields: ["location"],
        lost: { location: "自分の場所" },
        snapshot: null,
        title: "定例",
        reason: null,
        createdAt: "2026-02-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ];
    const { client } = await setup(server);
    await activate(client);
    expect(client.conflicts()).toMatchObject([
      {
        id: "k1",
        source: "server",
        kept: { location: "相手側の場所" },
        actions: ["restore", "dismiss"],
      },
    ]);
    await client.resolveConflict("k1", "restore");
    await client.flush();
    expect(server.calls).toContain("dismiss k1");
    expect(server.events.get(E1)?.location).toBe("自分の場所");
    expect(client.conflicts()).toEqual([]);
  });

  it("出欠の返事の書き戻しの失敗 (lost: null) は「閉じる」だけにする", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1 }));
    server.conflicts = [
      {
        id: "k9",
        calendarId: CALENDAR_ID,
        eventId: E1,
        kind: "write_failed",
        fields: ["attendees"],
        lost: null,
        snapshot: null,
        title: "定例",
        reason: "出欠の返事を送れませんでした: 403",
        createdAt: "2026-02-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ];
    const { client } = await setup(server);
    await activate(client);
    expect(client.conflicts()).toMatchObject([
      { id: "k9", kind: "write_failed", actions: ["dismiss"] },
    ]);
  });

  it("サーバーの snapshot (作成と同じ項目の形) から、新しい ID の予定として復元する", async () => {
    const server = new FakeCalendarServer();
    server.conflicts = [
      {
        id: "k2",
        calendarId: CALENDAR_ID,
        eventId: E1,
        kind: "remote_deleted",
        fields: ["summary"],
        lost: { summary: "自分の題名" },
        snapshot: {
          summary: "元の題名",
          location: "会議室",
          time: {
            allDay: false,
            startAt: "2026-03-10T01:00:00.000Z",
            endAt: "2026-03-10T02:00:00.000Z",
            startTimeZone: "Asia/Tokyo",
            endTimeZone: "Asia/Tokyo",
          },
          recurrence: { rrule: null, rdates: [], exdates: [] },
          parentId: null,
          recurrenceId: null,
        } as never,
        title: "元の題名",
        reason: null,
        createdAt: "2026-02-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ];
    const { client } = await setup(server);
    await activate(client);
    expect(client.conflicts()[0]?.snapshot).toMatchObject({
      id: E1,
      summary: "元の題名",
      allDay: false,
      startAt: "2026-03-10T01:00:00.000Z",
    });
    await client.resolveConflict("k2", "restore");
    await client.flush();
    const created = [...server.events.values()];
    expect(created).toHaveLength(1);
    expect(created[0]?.id).not.toBe(E1);
    expect(created[0]).toMatchObject({
      summary: "自分の題名",
      location: "会議室",
      startAt: "2026-03-10T01:00:00.000Z",
    });
  });

  it("まだ相手側に無い回の書き戻しの失敗は、回の変更として送り直す", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(
      event({
        id: E1,
        rrule: "FREQ=DAILY",
        startAt: "2026-03-10T01:00:00.000Z",
        endAt: "2026-03-10T02:00:00.000Z",
      }),
    );
    server.conflicts = [
      {
        id: "k3",
        calendarId: CALENDAR_ID,
        eventId: "00000000-0000-4000-8000-0000000000x1",
        kind: "write_failed",
        fields: ["summary"],
        lost: { summary: "この回だけ" },
        snapshot: {
          summary: "この回だけ",
          time: {
            allDay: false,
            startAt: "2026-03-11T01:00:00.000Z",
            endAt: "2026-03-11T02:00:00.000Z",
            startTimeZone: "Asia/Tokyo",
          },
          parentId: E1,
          recurrenceId: "2026-03-11T01:00:00.000Z",
        } as never,
        title: "この回だけ",
        reason: null,
        createdAt: "2026-02-01T00:00:00.000Z",
        resolvedAt: null,
      },
    ];
    const { client } = await setup(server);
    await activate(client);
    expect(client.conflicts()[0]).toMatchObject({
      eventId: E1,
      recurrenceId: "2026-03-11T01:00:00Z",
      actions: ["retry", "dismiss"],
    });
    await client.resolveConflict("k3", "retry");
    await client.flush();
    expect(server.calls).toContain(`occurrence ${E1} 2026-03-11T01:00:00Z`);
  });

  it("古いサーバー (/sync に競合の項目が無い) では、競合の一覧を取りに行かない", async () => {
    const server = new FakeCalendarServer();
    const { client } = await setup(server);
    await activate(client);
    expect(server.calls).not.toContain("conflicts");
    expect(client.conflicts()).toEqual([]);
  });

  it("不参加にして削除: オフラインでも返事と削除を順に預かり、返事を先に送る", async () => {
    const server = new FakeCalendarServer();
    const invited = event({
      id: E1,
      organizer: { email: "boss@example.com", self: false },
      attendees: [
        {
          email: "me@example.com",
          name: null,
          role: "required",
          status: "needs_action",
          self: true,
        },
      ],
    });
    server.addEvent(invited);
    const { client } = await setup(server);
    await activate(client);
    server.online = false;
    client.respond(E1, "declined");
    client.deleteEvent(E1);
    await vi.advanceTimersByTimeAsync(0);
    expect(client.queue().map((op) => op.kind)).toEqual(["respond", "delete"]);
    server.online = true;
    server.calls.length = 0;
    await client.flush();
    expect(server.calls.filter((call) => call.endsWith(E1))).toEqual([
      `respond ${E1}`,
      `delete ${E1}`,
    ]);
    expect(client.queue()).toEqual([]);
  });

  it("新しいサーバーで、主催者の印の無い古い控えは一度だけ since=0 から取り直す", async () => {
    const store = persistentStore();
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1, organizer: { email: "me@example.com" } }));
    const first = await setup(server, store);
    await activate(first.client);
    first.client.close();

    // サーバーが新しくなった: 応答に scheduling と organizer.self が入る (行は変わらない)。
    const current = server.calendars.get(CALENDAR_ID);
    if (current) {
      server.calendars.set(CALENDAR_ID, { ...current, scheduling: "server" });
    }
    const old = server.events.get(E1);
    if (old) {
      server.events.set(E1, {
        ...old,
        organizer: { email: "me@example.com", self: true },
      });
    }
    server.calls.length = 0;
    const second = await setup(server, store);
    await activate(second.client);
    await vi.advanceTimersByTimeAsync(0);
    await second.client.pull();
    expect(server.calls).toContain("sync 0");
    expect(
      second.client.range(RANGE)?.events.find((e) => e.id === E1)?.organizer,
    ).toEqual({ email: "me@example.com", self: true });
    // 印が揃ったら、もう取り直さない。
    server.calls.length = 0;
    await second.client.refreshCalendars();
    await second.client.pull();
    expect(server.calls).not.toContain("sync 0");
    second.client.close();
  });

  it("古いサーバー (scheduling が無い) では取り直さない", async () => {
    const server = new FakeCalendarServer();
    server.addEvent(event({ id: E1, organizer: { email: "me@example.com" } }));
    const { client } = await setup(server);
    await activate(client);
    server.calls.length = 0;
    await client.refreshCalendars();
    await client.pull();
    expect(server.calls).not.toContain("sync 0");
  });

  describe("取り消された招待・古いサーバーへの返事 (review-invites の 2 と 6)", () => {
    const invited = () =>
      event({
        id: E1,
        organizer: { email: "boss@example.com", self: false },
        attendees: [
          {
            email: "me@example.com",
            name: null,
            role: "required",
            status: "needs_action",
            self: true,
          },
          {
            email: "boss@example.com",
            name: null,
            role: "required",
            status: "accepted",
            self: false,
          },
        ],
      });

    it("予定が消えていた返事 (404 not_found) は「閉じる」だけで、復元を出さない", async () => {
      const server = new FakeCalendarServer();
      server.addEvent(invited());
      const { client } = await setup(server);
      await activate(client);
      // 主催者が取り消し、サーバーから消えた (端末はまだ知らない)。
      server.events.delete(E1);
      client.respond(E1, "accepted");
      await client.flush();
      expect(client.queue()).toEqual([]);
      expect(client.conflicts()).toMatchObject([
        {
          kind: "failed",
          reason: "not_found",
          snapshot: null,
          actions: ["dismiss"],
          opId: null,
        },
      ]);
      // 閉じても何も作らない (自分が主催者として招待が送られない)。
      server.calls.length = 0;
      await client.resolveConflict(client.conflicts()[0]?.id ?? "", "dismiss");
      await client.flush();
      expect(server.calls.some((call) => call.startsWith("create"))).toBe(
        false,
      );
    });

    it("不参加にして削除で予定が消えていたら、返事も削除も成功として扱う", async () => {
      const server = new FakeCalendarServer();
      server.addEvent(invited());
      const { client } = await setup(server);
      await activate(client);
      server.events.delete(E1);
      client.respond(E1, "declined");
      client.deleteEvent(E1);
      await client.flush();
      expect(client.queue()).toEqual([]);
      expect(client.conflicts()).toEqual([]);
    });

    it("出欠のルートが無い古いサーバー (404 コード無し) では、返事を捨てて後続の削除を通す", async () => {
      const server = new FakeCalendarServer();
      server.addEvent(invited());
      const api = server.api();
      const { client } = {
        client: await OfflineCalendarClient.open({
          userId: "u1",
          store: persistentStore(),
          api: {
            ...api,
            respondToEvent: async () => {
              throw new ApiError(404, null, null);
            },
          },
          isOnline: () => true,
          retryMs: 1_000,
        }),
      };
      await activate(client);
      client.respond(E1, "declined");
      client.deleteEvent(E1);
      await client.flush();
      expect(client.queue()).toEqual([]);
      expect(client.conflicts()).toEqual([]);
      expect(server.events.has(E1)).toBe(false);

      // 削除が続かなければ、閉じるだけの記録を残す。
      server.addEvent(invited());
      await client.pull();
      client.respond(E1, "accepted");
      await client.flush();
      expect(client.queue()).toEqual([]);
      expect(client.conflicts()).toMatchObject([
        { kind: "failed", reason: "unsupported", actions: ["dismiss"] },
      ]);
    });

    const remoteDeleted = (snapshot: Record<string, unknown>) => ({
      id: "k5",
      calendarId: CALENDAR_ID,
      eventId: E1,
      kind: "remote_deleted" as const,
      fields: [],
      lost: null,
      snapshot: {
        summary: "設計レビュー",
        time: {
          allDay: false,
          startAt: "2026-03-10T01:00:00.000Z",
          endAt: "2026-03-10T02:00:00.000Z",
          startTimeZone: "Asia/Tokyo",
          endTimeZone: "Asia/Tokyo",
        },
        recurrence: { rrule: null, rdates: [], exdates: [] },
        attendees: [
          { email: "boss@example.com", name: null, role: "required" },
          { email: "me@example.com", name: null, role: "required" },
        ],
        parentId: null,
        recurrenceId: null,
        ...snapshot,
      } as never,
      title: "設計レビュー",
      reason: null,
      createdAt: "2026-02-01T00:00:00.000Z",
      resolvedAt: null,
    });

    it("主催者の分からない記録 (招待かもしれない) からの復元は、参加者を付けずに作る", async () => {
      const server = new FakeCalendarServer();
      server.conflicts = [remoteDeleted({})];
      const { client } = await setup(server);
      await activate(client);
      expect(client.conflicts()[0]?.snapshot?.organizer).toBeNull();
      await client.resolveConflict("k5", "restore");
      await client.flush();
      const created = [...server.events.values()];
      expect(created).toHaveLength(1);
      expect(created[0]).toMatchObject({ summary: "設計レビュー" });
      expect(created[0]?.attendees).toEqual([]);
      expect(server.bodies.at(-1)).not.toHaveProperty("attendees");
    });

    it("自分が主催者の記録からの復元は、参加者を付けたまま作る", async () => {
      const server = new FakeCalendarServer();
      server.conflicts = [
        remoteDeleted({ organizer: { email: "me@example.com", self: true } }),
      ];
      const { client } = await setup(server);
      await activate(client);
      await client.resolveConflict("k5", "restore");
      await client.flush();
      const created = [...server.events.values()];
      expect(created[0]?.attendees.map((attendee) => attendee.email)).toEqual([
        "boss@example.com",
        "me@example.com",
      ]);
    });
  });
});

describe("OfflineCalendarClient (アカウントの祝日)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("国や地域の分かるアカウントの祝日は、一覧・予定・検索のどれにも出さない", async () => {
    const HOLIDAYS_ID = "00000000-0000-4000-8000-0000000000c2";
    const server = new FakeCalendarServer();
    server.addCalendar(
      calendar({
        id: HOLIDAYS_ID,
        name: "日本の祝日",
        readOnly: true,
        holidays: true,
        holidayRegion: "jp",
      }),
    );
    server.addEvent(event({ id: E1 }));
    server.addEvent(
      event({
        id: "00000000-0000-4000-8000-000000000e02",
        calendarId: HOLIDAYS_ID,
        summary: "定例の祝日",
      }),
    );
    const { client } = await setup(server);
    await activate(client);
    expect(client.calendars()?.map((c) => c.id)).toEqual([CALENDAR_ID]);
    expect(summaries(client)).toEqual(["定例"]);
    expect((await client.search("定例")).map((e) => e.summary)).toEqual([
      "定例",
    ]);
  });
  it("予定を別のカレンダーへ移すと、すぐ移動先に出て、送った後も移動先に残る", async () => {
    const server = new FakeCalendarServer();
    const OTHER = "00000000-0000-4000-8000-0000000000c2";
    server.addCalendar(calendar({ id: OTHER, name: "仕事" }));
    server.addEvent(event({ id: E1 }));
    const { client } = await setup(server);
    await activate(client);
    server.online = false;
    client.moveEvent(E1, OTHER);
    expect(client.range(RANGE)?.events.map((e) => e.calendarId)).toEqual([
      OTHER,
    ]);
    expect(client.queue().map((o) => o.kind)).toEqual(["move"]);
    server.online = true;
    client.retryNow();
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();
    expect(client.queue()).toEqual([]);
    expect(server.events.get(E1)?.calendarId).toBe(OTHER);
    expect(client.range(RANGE)?.events.map((e) => e.calendarId)).toEqual([
      OTHER,
    ]);
    // 送った本文の moveId は操作の ID。
    expect(server.bodies.at(-1)).toMatchObject({ calendarId: OTHER });
  });

  it("招待された予定を移せなかったら、元のカレンダーに戻して知らせる (やり直しは出さない)", async () => {
    const server = new FakeCalendarServer();
    const OTHER = "00000000-0000-4000-8000-0000000000c2";
    server.addCalendar(calendar({ id: OTHER, name: "仕事" }));
    server.addEvent(event({ id: E1 }));
    server.moveErrors.set(E1, "invited");
    const { client } = await setup(server);
    await activate(client);
    client.moveEvent(E1, OTHER);
    await vi.advanceTimersByTimeAsync(0);
    await client.flush();
    expect(client.queue()).toEqual([]);
    expect(client.range(RANGE)?.events.map((e) => e.calendarId)).toEqual([
      CALENDAR_ID,
    ]);
    const [notice] = client.conflicts();
    expect(notice).toMatchObject({
      kind: "failed",
      reason: "invited",
      calendarId: CALENDAR_ID,
      actions: ["dismiss"],
    });
  });
});
