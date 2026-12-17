import { describe, expect, it } from "vitest";
import type { Attendee, CalendarEvent } from "@/lib/calendar/api";
import { calendar, event } from "@/lib/calendar/offline/test-support";
import {
  canRespondTo,
  needsAccounts,
  rsvpExtras,
  serverHandlesRsvp,
} from "@/lib/calendar/rsvp";

const ACCOUNT = "00000000-0000-4000-8000-0000000000a1";
const self = (email: string): Attendee => ({
  email,
  name: null,
  role: "required",
  status: "needs_action",
  self: true,
});
const invited = (email = "me@example.com"): CalendarEvent =>
  event({
    organizer: { email: "boss@example.com", self: false },
    attendees: [self(email)],
  });

describe("出欠を返してよいか (review-invites の 3 と 6)", () => {
  it("カレンダーに scheduling が無い古いサーバーでは返さない", () => {
    expect(serverHandlesRsvp(calendar())).toBe(false);
    expect(canRespondTo(invited(), calendar({ source: "google" }))).toBe(false);
    expect(canRespondTo(invited(), calendar({ scheduling: "none" }))).toBe(
      true,
    );
    expect(canRespondTo(invited(), undefined)).toBe(false);
  });

  it("参加者でない (主催者・他人の予定) なら返さない", () => {
    const cal = calendar({ scheduling: "server" });
    expect(
      canRespondTo(
        { ...invited(), organizer: { email: "me@example.com", self: true } },
        cal,
      ),
    ).toBe(false);
    expect(canRespondTo({ ...invited(), attendees: [] }, cal)).toBe(false);
  });

  it("サーバーの canRespond があればそれに従う", () => {
    const cal = calendar({ scheduling: "server", accountId: ACCOUNT });
    expect(canRespondTo({ ...invited(), canRespond: false }, cal, [])).toBe(
      false,
    );
    expect(
      canRespondTo(
        { ...invited("other@example.com"), canRespond: true },
        { ...cal, accessRole: "writer", primary: false },
        [],
      ),
    ).toBe(true);
  });

  it("primary / accessRole の無いサーバー・カレンダーは今までどおり返せる", () => {
    const cal = calendar({ scheduling: "server", accountId: ACCOUNT });
    expect(canRespondTo(invited("other@example.com"), cal, [])).toBe(true);
    expect(needsAccounts(cal)).toBe(false);
  });

  it("共有カレンダー: primary か owner、または self がアカウントのアドレスのときだけ", () => {
    const shared = calendar({
      source: "google",
      scheduling: "server",
      accountId: ACCOUNT,
      primary: false,
      accessRole: "writer",
    });
    const accounts = [{ id: ACCOUNT, email: "ME@example.com " }];
    expect(needsAccounts(shared)).toBe(true);
    expect(
      canRespondTo(invited("colleague@example.com"), shared, accounts),
    ).toBe(false);
    expect(canRespondTo(invited("me@example.com"), shared, accounts)).toBe(
      true,
    );
    expect(canRespondTo(invited("me@example.com"), shared, null)).toBe(false);
    expect(
      canRespondTo(invited("colleague@example.com"), {
        ...shared,
        primary: true,
      }),
    ).toBe(true);
    expect(
      canRespondTo(invited("colleague@example.com"), {
        ...shared,
        accessRole: "owner",
      }),
    ).toBe(true);
    expect(needsAccounts({ ...shared, accessRole: "owner" })).toBe(false);
  });
});

describe("コメントと知らせない返事を出すか (rsvpExtras)", () => {
  const sender = { id: ACCOUNT, email: "me@example.com" };
  it("Google・Microsoft はどちらも出す", () => {
    for (const source of ["google", "microsoft"] as const) {
      expect(
        rsvpExtras(invited(), calendar({ source, scheduling: "server" }), []),
      ).toEqual({ comment: true, silent: true });
    }
  });
  it("Orbit が返事のメールを送るカレンダーはどちらも出す", () => {
    expect(
      rsvpExtras(
        invited(),
        calendar({ source: "caldav", scheduling: "mail" }),
        [sender],
      ),
    ).toEqual({ comment: true, silent: true });
  });
  it("返事をサーバーが送る CalDAV と、主催者に届かないカレンダーでは出さない", () => {
    const none = { comment: false, silent: false };
    expect(
      rsvpExtras(
        invited(),
        calendar({ source: "caldav", scheduling: "server" }),
        [sender],
      ),
    ).toEqual(none);
    expect(
      rsvpExtras(
        invited(),
        calendar({ source: "caldav", scheduling: "none" }),
        [sender],
      ),
    ).toEqual(none);
    expect(
      rsvpExtras(
        invited(),
        calendar({ source: "caldav", scheduling: "mail" }),
        [],
      ),
    ).toEqual(none);
    expect(rsvpExtras(invited(), undefined, [sender])).toEqual(none);
  });
});
