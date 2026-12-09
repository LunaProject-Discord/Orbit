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

/** 文字列を 1 文字 1 バイトのバイト列にする (\x1b や 8 ビットのバイトをそのまま書くため)。 */
function bytesOf(...chunks: (string | Uint8Array)[]): Uint8Array {
  const parts = chunks.map((chunk) =>
    typeof chunk === "string"
      ? Uint8Array.from(chunk, (c) => c.charCodeAt(0))
      : chunk,
  );
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

const utf8 = (text: string) => new TextEncoder().encode(text);

describe("decodeSource", () => {
  it("UTF-8 として読む", () => {
    const bytes = utf8("Subject: テスト\r\n\r\n本文");
    expect(decodeSource(bytes)).toEqual({
      text: "Subject: テスト\r\n\r\n本文",
      converted: false,
    });
  });

  it("UTF-8 として読めないバイトは置き換え文字にする", () => {
    expect(decodeSource(new Uint8Array([0x41, 0xff, 0x42])).text).toBe("A�B");
  });

  it("ISO-2022-JP の本文を読める文字にする (ESC を残さない)", () => {
    // 「お世話に」を ISO-2022-JP で書いたもの。
    const bytes = bytesOf(
      'Content-Type: text/plain; charset="iso-2022-jp"\r\n\r\n',
      "\x1b$B$*@$OC$K\x1b(B\r\n",
    );
    const result = decodeSource(bytes);
    expect(result.text).toBe(
      'Content-Type: text/plain; charset="iso-2022-jp"\r\n\r\nお世話に\r\n',
    );
    expect(result.converted).toBe(true);
  });

  it("multipart の各部分をそれぞれの charset で読み、区切りや見出しはそのまま", () => {
    const sjis = new Uint8Array([0x82, 0xa0]); // 「あ」(Shift_JIS)
    const latin1 = new Uint8Array([0xe9]); // 「é」(ISO-8859-1)
    const bytes = bytesOf(
      "Subject: =?iso-2022-jp?B?GyRCJUYlOSVIGyhC?=\r\n",
      'Content-Type: multipart/mixed;\r\n\tboundary="b1"\r\n\r\n',
      "preamble\r\n",
      "--b1\r\n",
      "Content-Type: text/plain; charset=Shift_JIS\r\n",
      "Content-Transfer-Encoding: 8bit\r\n\r\n",
      sjis,
      "\r\n--b1\r\n",
      "Content-Type: text/html; charset=iso-8859-1\r\n\r\n",
      latin1,
      "\r\n--b1\r\n",
      "Content-Type: text/plain; charset=utf-8\r\n",
      "Content-Transfer-Encoding: base64\r\n\r\n",
      "44GC\r\n",
      "--b1--\r\n",
      "epilogue\r\n",
    );
    expect(decodeSource(bytes).text).toBe(
      "Subject: =?iso-2022-jp?B?GyRCJUYlOSVIGyhC?=\r\n" +
        'Content-Type: multipart/mixed;\r\n\tboundary="b1"\r\n\r\n' +
        "preamble\r\n" +
        "--b1\r\n" +
        "Content-Type: text/plain; charset=Shift_JIS\r\n" +
        "Content-Transfer-Encoding: 8bit\r\n\r\n" +
        "あ" +
        "\r\n--b1\r\n" +
        "Content-Type: text/html; charset=iso-8859-1\r\n\r\n" +
        "é" +
        "\r\n--b1\r\n" +
        "Content-Type: text/plain; charset=utf-8\r\n" +
        "Content-Transfer-Encoding: base64\r\n\r\n" +
        "44GC\r\n" +
        "--b1--\r\n" +
        "epilogue\r\n",
    );
  });

  it("入れ子の multipart と添付のメール (message/rfc822) の中も読む", () => {
    const bytes = bytesOf(
      'Content-Type: multipart/mixed; boundary="outer"\n\n',
      "--outer\n",
      'Content-Type: multipart/alternative; boundary="inner"\n\n',
      "--inner\n",
      "Content-Type: text/plain; charset=euc-jp\n\n",
      new Uint8Array([0xa4, 0xa2]), // 「あ」(EUC-JP)
      "\n--inner--\n",
      "--outer\n",
      "Content-Type: message/rfc822\n\n",
      "Content-Type: text/plain; charset=iso-2022-jp\n\n",
      '\x1b$B$"\x1b(B\n',
      "--outer--\n",
    );
    const { text } = decodeSource(bytes);
    expect(text).toContain("euc-jp\n\nあ\n--inner--");
    expect(text).toContain("iso-2022-jp\n\nあ\n--outer--");
    expect(text).not.toContain("\x1b");
  });

  it("ASCII だけの本文や UTF-8 の本文は直したことにしない", () => {
    const bytes = bytesOf(
      "Content-Type: text/plain; charset=iso-2022-jp\r\n\r\nHello\r\n",
    );
    expect(decodeSource(bytes).converted).toBe(false);
    const utf8Body = utf8(
      "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nこんにちは",
    );
    expect(decodeSource(utf8Body)).toEqual({
      text: "Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\nこんにちは",
      converted: false,
    });
  });

  it("知らない charset は UTF-8 として読む", () => {
    const bytes = utf8(
      "Content-Type: text/plain; charset=x-unknown\r\n\r\nテスト",
    );
    expect(decodeSource(bytes).text).toBe(
      "Content-Type: text/plain; charset=x-unknown\r\n\r\nテスト",
    );
  });

  it("cp932 は Shift_JIS として読む", () => {
    const bytes = bytesOf(
      "Content-Type: text/plain; charset=cp932\r\n\r\n",
      new Uint8Array([0x82, 0xa0]),
    );
    expect(decodeSource(bytes).text).toBe(
      "Content-Type: text/plain; charset=cp932\r\n\r\nあ",
    );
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
