import { describe, expect, it, vi } from "vitest";
import {
  decodeSource,
  onMessageSourceRequest,
  openMessageSource,
  sourceFilename,
} from "./message-source";

describe("sourceFilename", () => {
  it("件名に .eml を付ける", () => {
    expect(sourceFilename("会議の資料")).toBe("会議の資料.eml");
  });

  it("ファイル名に使えない文字を _ にする", () => {
    expect(sourceFilename('Re: a/b\\c*d?"e"<f>|g')).toBe(
      "Re_ a_b_c_d__e__f__g.eml",
    );
  });

  it("末尾のピリオドと空白を取り除く", () => {
    expect(sourceFilename("お知らせ... ")).toBe("お知らせ.eml");
  });

  it("件名が無ければ message.eml", () => {
    expect(sourceFilename("")).toBe("message.eml");
    expect(sourceFilename("  \t")).toBe("message.eml");
  });

  it("長い件名は 100 文字で切る (サロゲートペアを分けない)", () => {
    const name = sourceFilename("😀".repeat(150));
    expect(Array.from(name.replace(/\.eml$/, ""))).toHaveLength(100);
    expect(name).not.toContain("�");
  });
});

describe("decodeSource", () => {
  it("UTF-8 として読む", () => {
    const bytes = new TextEncoder().encode("Subject: テスト\r\n\r\n本文");
    expect(decodeSource(bytes)).toBe("Subject: テスト\r\n\r\n本文");
  });

  it("UTF-8 として読めないバイトは置き換え文字にする", () => {
    expect(decodeSource(new Uint8Array([0x41, 0xff, 0x42]))).toBe("A�B");
  });
});

describe("openMessageSource", () => {
  it("受け取りを登録している画面に伝え、やめたら伝えない", () => {
    const listener = vi.fn();
    const stop = onMessageSourceRequest(listener);
    openMessageSource({ id: "a", subject: "件名" });
    expect(listener).toHaveBeenCalledWith({ id: "a", subject: "件名" });
    stop();
    openMessageSource({ id: "b", subject: "" });
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
