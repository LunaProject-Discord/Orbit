import { describe, expect, it } from "vitest";
import {
  composeRequestFromNative,
  parseMailto,
  webcalToHttps,
} from "@/lib/mailto";

describe("parseMailto", () => {
  it("あて先・件名・本文を読む", () => {
    expect(
      parseMailto(
        "mailto:a@example.com,b@example.com?subject=%E3%81%93%E3%82%93%E3%81%AB%E3%81%A1%E3%81%AF&body=1%E8%A1%8C%E7%9B%AE%0D%0A2+%E8%A1%8C%E7%9B%AE&cc=c@example.com&BCC=d@example.com",
      ),
    ).toEqual({
      to: ["a@example.com", "b@example.com"],
      cc: ["c@example.com"],
      bcc: ["d@example.com"],
      subject: "こんにちは",
      // + は空白にしない (RFC 6068)。
      body: "1行目\n2+行目",
    });
  });

  it("あて先が無くても読める・to= のあて先も足す・重複は 1 つにする", () => {
    expect(
      parseMailto("MAILTO:?to=a@example.com&to=A@example.com,b@example.com"),
    ).toEqual({
      to: ["a@example.com", "b@example.com"],
      cc: [],
      bcc: [],
      subject: "",
      body: "",
    });
  });

  it("件名の改行は空白にする (ヘッダーを足されないように)", () => {
    expect(
      parseMailto("mailto:a@example.com?subject=a%0D%0ABcc:%20x@example.com")
        ?.subject,
    ).toBe("a Bcc: x@example.com");
  });

  it("壊れた % の符号はそのまま残す", () => {
    expect(
      parseMailto("mailto:a@example.com?subject=100%&body=%E3%81%82"),
    ).toMatchObject({
      subject: "100%",
      body: "あ",
    });
  });

  it("mailto: でなければ null", () => {
    expect(parseMailto("https://example.com")).toBeNull();
    expect(parseMailto(`mailto:${"a".repeat(70 * 1024)}`)).toBeNull();
  });
});

describe("composeRequestFromNative", () => {
  it("mailto: の URL と extras を合わせる", () => {
    expect(
      composeRequestFromNative({
        url: "mailto:a@example.com",
        to: ["b@example.com"],
        cc: [],
        bcc: ["c@example.com"],
        subject: "件名",
        body: "本文\r\n2 行目",
      }),
    ).toEqual({
      to: ["a@example.com", "b@example.com"],
      cc: [],
      bcc: ["c@example.com"],
      subject: "件名",
      body: "本文\n2 行目",
    });
  });

  it("「共有」の添付を引き継げなかったことを伝える", () => {
    expect(
      composeRequestFromNative({
        body: "見てください",
        attachmentsDropped: true,
      }),
    ).toEqual({
      to: [],
      cc: [],
      bcc: [],
      subject: "",
      body: "見てください",
      attachmentsDropped: true,
    });
  });

  it("形が違えば null", () => {
    expect(composeRequestFromNative(null)).toBeNull();
    expect(composeRequestFromNative("mailto:a@example.com")).toBeNull();
    expect(composeRequestFromNative({ url: "https://example.com" })).toBeNull();
  });
});

describe("webcalToHttps", () => {
  it("webcal: と webcals: を https: にする", () => {
    expect(webcalToHttps("webcal://example.com/cal.ics?x=1")).toBe(
      "https://example.com/cal.ics?x=1",
    );
    expect(webcalToHttps("WEBCALS://example.com/a.ics")).toBe(
      "https://example.com/a.ics",
    );
  });

  it("webcal: でなければ null", () => {
    expect(webcalToHttps("https://example.com/a.ics")).toBeNull();
    expect(webcalToHttps("webcal://")).toBeNull();
  });
});
