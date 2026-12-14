import { describe, expect, it } from "vitest";
import { moveKeepsInvites, moveNotifiesAttendees } from "@/lib/calendar/move";

const google = (accountId: string | null) => ({
  source: "google" as const,
  accountId,
});
const people = {
  attendees: { list: [{ address: "a@example.com" }], text: "" },
};
const nobody = { attendees: { list: [] as { address: string }[], text: "" } };

describe("予定を別のカレンダーへ移すときの決まり", () => {
  it("Google の同じアカウントの中だけ、招待がそのまま残る", () => {
    expect(moveKeepsInvites(google("a1"), google("a1"))).toBe(true);
    expect(moveKeepsInvites(google("a1"), google("a2"))).toBe(false);
    expect(
      moveKeepsInvites(google("a1"), { source: "microsoft", accountId: "a1" }),
    ).toBe(false);
    expect(moveKeepsInvites(google(null), google(null))).toBe(false);
  });

  it("作り直しになる移動で参加者がいれば、確認を出す", () => {
    const outlook = { source: "microsoft" as const, accountId: "a2" };
    expect(moveNotifiesAttendees(people, google("a1"), outlook)).toBe(true);
    expect(moveNotifiesAttendees(nobody, google("a1"), outlook)).toBe(false);
    expect(moveNotifiesAttendees(people, google("a1"), google("a1"))).toBe(
      false,
    );
  });
});
