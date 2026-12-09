import { describe, expect, it } from "vitest";
import { sendsPasswordElsewhere } from "./accounts.js";

const saved = {
  imapHost: "imap.example.com",
  imapSecure: true,
  smtpHost: "smtp.example.com",
  smtpSecure: true,
};
const next = {
  imap: { host: "imap.example.com", secure: true },
  smtp: { host: "smtp.example.com", secure: true },
};

describe("sendsPasswordElsewhere", () => {
  it("ホストも暗号化も変わらなければ、保存済みのパスワードを使える", () => {
    expect(sendsPasswordElsewhere(saved, next)).toBe(false);
    expect(
      sendsPasswordElsewhere(saved, {
        imap: { host: " IMAP.Example.com ", secure: true },
        smtp: null,
      }),
    ).toBe(false);
  });

  it("受信か送信のホストが変わるなら、パスワードの入れ直しを求める", () => {
    expect(
      sendsPasswordElsewhere(saved, {
        ...next,
        imap: { host: "imap.other.example", secure: true },
      }),
    ).toBe(true);
    expect(
      sendsPasswordElsewhere(saved, {
        ...next,
        smtp: { host: "smtp.other.example", secure: true },
      }),
    ).toBe(true);
  });

  it("暗号化を外すなら、パスワードの入れ直しを求める", () => {
    expect(
      sendsPasswordElsewhere(saved, {
        ...next,
        imap: { host: "imap.example.com", secure: false },
      }),
    ).toBe(true);
    expect(
      sendsPasswordElsewhere(saved, {
        ...next,
        smtp: { host: "smtp.example.com", secure: false },
      }),
    ).toBe(true);
  });

  it("受信専用のアカウントに送信サーバーを足すとき、受信と同じホストなら求めない", () => {
    const receiveOnly = { ...saved, smtpHost: null, smtpSecure: false };
    expect(
      sendsPasswordElsewhere(receiveOnly, {
        ...next,
        smtp: { host: "imap.example.com", secure: true },
      }),
    ).toBe(false);
    expect(sendsPasswordElsewhere(receiveOnly, next)).toBe(true);
  });
});
