// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { MessageDetail } from "@/lib/api";
import {
  buildDraftFrom,
  draftAsFormat,
  draftBody,
  draftSaveInput,
  hasFormatting,
  htmlToText,
  newDraft,
  PARAGRAPH_STYLE,
  parseAddressList,
  replaceSignature,
  replaceTextSignature,
  resolveRecipients,
  restoreDeferredImages,
  sanitizeHtml,
  senderAccount,
  textToHtml,
  withComposeRequest,
  withReplyText,
} from "@/lib/compose";

describe("parseAddressList", () => {
  it("名前付きとアドレスだけの宛先を読み取る", () => {
    expect(
      parseAddressList(
        '山田 太郎 <yamada@example.com>, b@example.com; "Doe, John" <john@example.com>',
      ),
    ).toEqual({
      addresses: [
        { name: "山田 太郎", address: "yamada@example.com" },
        { address: "b@example.com" },
        { name: "Doe, John", address: "john@example.com" },
      ],
      invalid: [],
    });
  });

  it("読み取れないものを invalid に入れ、重複は 1 件にする", () => {
    expect(parseAddressList("a@example.com, 山田, A@example.com,")).toEqual({
      addresses: [{ address: "a@example.com" }],
      invalid: ["山田"],
    });
    expect(parseAddressList("  ")).toEqual({ addresses: [], invalid: [] });
  });
});

describe("resolveRecipients", () => {
  it("入力途中の文字列も宛先として確定し、重複は足さない", () => {
    expect(
      resolveRecipients({
        list: [{ address: "a@example.com" }],
        text: "A@example.com, b@example.com, だれか",
      }),
    ).toEqual({
      addresses: [{ address: "a@example.com" }, { address: "b@example.com" }],
      invalid: ["だれか"],
    });
  });
});

const original: MessageDetail = {
  id: "m1",
  accountId: "acc1",
  threadKey: "t1",
  subject: "打ち合わせの件",
  from: [{ name: "山田", address: "yamada@example.com" }],
  to: [{ address: "me@example.com" }, { address: "sato@example.com" }],
  cc: [{ address: "suzuki@example.com" }],
  bcc: [],
  replyTo: [],
  sentAt: "2026-11-20T01:00:00.000Z",
  receivedAt: "2026-11-20T01:00:05.000Z",
  snippet: "",
  size: 0,
  hasAttachments: false,
  bodyText: "明日の 10 時でいかがですか。\n\n<b>念のため</b>\n> 前の引用",
  bodyHtml: null,
  bodyFetchedAt: "2026-11-20T01:00:06.000Z",
  seen: true,
  flagged: false,
  answered: false,
  draft: false,
  attachments: [],
};
const accounts = [{ id: "acc1", email: "Me@example.com" }];
const build = (
  mode: "reply" | "replyAll" | "forward",
  message: MessageDetail = original,
) => buildDraftFrom(mode, message, accounts);
const SIGNATURE = "<div><b>あおい</b></div><div>aoi@example.com</div>";
const signed = [{ ...accounts[0], signatureHtml: SIGNATURE }] as {
  id: string;
  email: string;
  signatureHtml: string;
}[];

describe("受信専用のアカウント", () => {
  const receiveOnly = {
    id: "acc1",
    email: "Me@example.com",
    protocol: "pop3" as const,
    smtpHost: null,
  };
  const sendable = {
    id: "acc2",
    email: "other@example.com",
    protocol: "imap" as const,
    smtpHost: "smtp.example.com",
    signatureHtml: SIGNATURE,
  };

  it("senderAccount は受信専用のアカウントを避ける", () => {
    expect(senderAccount([receiveOnly, sendable], "acc1")?.id).toBe("acc2");
    expect(senderAccount([receiveOnly, sendable], "acc2")?.id).toBe("acc2");
    expect(senderAccount([receiveOnly, sendable], null)?.id).toBe("acc2");
    expect(senderAccount([receiveOnly], "acc1")).toBeNull();
    // Microsoft Graph のアカウントは SMTP を使わないが、送信できる。
    expect(
      senderAccount(
        [{ id: "g", protocol: "graph" as const, smtpHost: null }],
        "g",
      )?.id,
    ).toBe("g");
  });

  it("受信専用のアカウントに届いたメールへの返信は、送信できるアカウントから送る", () => {
    const draft = buildDraftFrom("replyAll", original, [receiveOnly, sendable]);
    expect(draft.accountId).toBe("acc2");
    // 別のアカウントから送るので、会話の署名は当てはまらない。アカウントの署名を使う。
    expect(draft.threadKey).toBeNull();
    expect(draft.html).toContain("aoi@example.com");
    // 受信専用のアカウントのアドレスも自分のものとして扱い、Cc には入れない。
    expect(draft.cc.list.map((entry) => entry.address)).toEqual([
      "sato@example.com",
      "suzuki@example.com",
    ]);
  });

  it("送信できるアカウントが無ければ、受け取ったアカウントのままにする", () => {
    const draft = buildDraftFrom("forward", original, [receiveOnly]);
    expect(draft.accountId).toBe("acc1");
  });
});

describe("buildDraftFrom", () => {
  it("返信は差出人だけに宛て、本文を引用する", () => {
    const draft = build("reply");
    expect(draft).toMatchObject({
      accountId: "acc1",
      mode: "reply",
      sourceMessageId: "m1",
      to: { list: [{ name: "山田", address: "yamada@example.com" }], text: "" },
      cc: { list: [], text: "" },
      subject: "Re: 打ち合わせの件",
    });
    // 先頭に書き始めるための空行があり、元の本文は引用として入る。
    expect(
      draft.html.startsWith(
        '<div><br></div><div><br></div><div data-quote=""><div>',
      ),
    ).toBe(true);
    // 元の本文にあったタグは、文字としてそのまま出る。
    expect(draft.html).toContain("&lt;b&gt;念のため&lt;/b&gt;");
    const text = htmlToText(sanitizeHtml(draft.html));
    expect(text).toContain(
      "> 明日の 10 時でいかがですか。\n>\n> <b>念のため</b>\n>> 前の引用",
    );
    // 誰のいつのメールかは、引用の前の行に書く。
    expect(text).toMatch(/^2026.*山田 <yamada@example\.com>:\n> 明日/m);
  });

  it("HTML のメールは、書式を保ったまま引用する", () => {
    const draft = build("reply", {
      ...original,
      bodyText: "テキスト版",
      bodyHtml:
        '<html><head><style>p{color:red}</style></head><body><p style="color:#333;text-align:center">こんにちは <b>太字</b></p>' +
        '<div style="display:none">隠した文</div><img src="https://example.com/track.gif" alt="ロゴ">' +
        '<table><tr><td colspan="2" onclick="x()">表</td></tr></table><script>alert(1)</script></body></html>',
    });
    expect(draft.html).toContain(
      '<blockquote><p style="text-align:center">こんにちは <b>太字</b></p>' +
        '[画像: ロゴ]<table><tbody><tr><td colspan="2" style="padding:0 1em 0 0;vertical-align:top">表</td></tr></tbody></table></blockquote>',
    );
    const text = htmlToText(sanitizeHtml(draft.html));
    expect(text).toContain("> こんにちは 太字");
    expect(text).not.toContain("隠した文");
    expect(text).not.toContain("テキスト版");
  });

  it("返信では、署名を引用の前に入れる", () => {
    const draft = buildDraftFrom("reply", original, signed);
    expect(draft.html).toMatch(
      /^<div><br><\/div><div><br><\/div><div data-signature=""><div><b>あおい<\/b><\/div><div>aoi@example\.com<\/div><\/div><div><br><\/div><div data-quote="">/,
    );
    // 送信用に整えても、署名と引用の目印は残る。
    expect(sanitizeHtml(draft.html)).toContain('<div data-signature="">');
  });

  it("全員に返信は、自分以外の宛先を Cc に入れる", () => {
    const draft = build("replyAll");
    expect(draft.to.list).toEqual([
      { name: "山田", address: "yamada@example.com" },
    ]);
    expect(draft.cc.list).toEqual([
      { address: "sato@example.com" },
      { address: "suzuki@example.com" },
    ]);
  });

  it("Reply-To があればそちらへ返信し、Re: は重ねない", () => {
    const draft = build("reply", {
      ...original,
      subject: "RE: 打ち合わせの件",
      replyTo: [{ address: "list@example.com" }],
    });
    expect(draft.to.list).toEqual([{ address: "list@example.com" }]);
    expect(draft.subject).toBe("RE: 打ち合わせの件");
  });

  it("自分が送ったメールへの返信は、元の宛先へ送る", () => {
    const draft = build("replyAll", {
      ...original,
      from: [{ address: "me@example.com" }],
      to: [{ address: "yamada@example.com" }],
    });
    expect(draft.to.list).toEqual([{ address: "yamada@example.com" }]);
    expect(draft.cc.list).toEqual([{ address: "suzuki@example.com" }]);
  });

  it("転送は宛先を空にし、元のメールの情報を本文に入れる", () => {
    const draft = build("forward");
    expect(draft).toMatchObject({
      mode: "forward",
      to: { list: [], text: "" },
      subject: "Fwd: 打ち合わせの件",
    });
    const text = htmlToText(draft.html);
    expect(text).toContain("---------- 転送メッセージ ----------");
    expect(text).toContain("差出人: 山田 <yamada@example.com>");
    expect(text).toContain("明日の 10 時でいかがですか。\n\n<b>念のため</b>");
  });
});

describe("連絡先・会話ごとの署名", () => {
  const rule = (
    kind: "contact" | "thread",
    key: string,
    signatureHtml: string | null,
  ) => ({
    id: `${kind}:${key}`,
    kind,
    accountId: kind === "thread" ? "acc1" : null,
    key,
    label: null,
    signatureHtml,
    updatedAt: "2026-11-22T00:00:00.000Z",
  });

  it("返信の宛先に連絡先の署名があれば、アカウントの署名の代わりに入れる", () => {
    const draft = buildDraftFrom("reply", original, signed, [
      rule("contact", "yamada@example.com", "<div>山田さん向け</div>"),
    ]);
    expect(draft.html).toContain(
      '<div data-signature=""><div>山田さん向け</div></div>',
    );
    expect(draft.html).not.toContain("aoi@example.com");
  });

  it("会話の署名は連絡先の署名より優先し、転送にも入る", () => {
    const rules = [
      rule("contact", "yamada@example.com", "<div>山田さん向け</div>"),
      rule("thread", "t1", "<div>この会話用</div>"),
    ];
    for (const mode of ["reply", "forward"] as const) {
      const draft = buildDraftFrom(mode, original, signed, rules);
      expect(draft.threadKey).toBe("t1");
      expect(draft.html).toContain(
        '<div data-signature=""><div>この会話用</div></div>',
      );
    }
  });

  it("「署名を付けない」の会話では、署名を入れない", () => {
    const draft = buildDraftFrom("reply", original, signed, [
      rule("thread", "t1", null),
    ]);
    expect(draft.html).not.toContain("data-signature");
  });
});

describe("withReplyText", () => {
  it("書いた文章を、引用の前に入れる", () => {
    const draft = withReplyText(build("reply"), "了解です。\n\n<よろしく>");
    expect(
      draft.html.startsWith(
        '<div>了解です。</div><div><br></div><div>&lt;よろしく&gt;</div><div><br></div><div data-quote="">',
      ),
    ).toBe(true);
  });

  it("何も書いていなければ、下書きを変えない", () => {
    const draft = build("reply");
    expect(withReplyText(draft, "  \n")).toBe(draft);
  });
});

describe("署名", () => {
  it("新しいメールには、書き始める空行のあとに署名を入れる", () => {
    expect(newDraft("acc1", SIGNATURE).html).toBe(
      `<div><br></div><div><br></div><div data-signature="">${SIGNATURE}</div>`,
    );
    expect(newDraft("acc1", null).html).toBe("");
    // 空行だけの署名は、署名なしとして扱う。
    expect(newDraft("acc1", "<div><br></div>").html).toBe("");
  });

  it("差出人を変えたら、署名を入れ替える", () => {
    const html = `<div>本文</div><div data-signature="">${SIGNATURE}</div><div>追記</div>`;
    expect(replaceSignature(html, "<div>別の署名</div>")).toBe(
      '<div>本文</div><div data-signature=""><div>別の署名</div></div><div>追記</div>',
    );
    // 署名のないアカウントに変えたら、署名を外す。
    expect(replaceSignature(html, null)).toBe("<div>本文</div><div>追記</div>");
  });

  it("署名が入っていなければ、引用の前か末尾に入れる", () => {
    expect(
      replaceSignature(
        '<div>本文</div><div data-quote=""><blockquote>引用</blockquote></div>',
        "<div>署名</div>",
      ),
    ).toBe(
      '<div>本文</div><div data-signature=""><div>署名</div></div><div><br></div><div data-quote=""><blockquote>引用</blockquote></div>',
    );
    expect(replaceSignature("<div>本文</div>", "<div>署名</div>")).toBe(
      '<div>本文</div><div><br></div><div data-signature=""><div>署名</div></div>',
    );
    expect(replaceSignature("<div>本文</div>", null)).toBe("<div>本文</div>");
  });
});

describe("sanitizeHtml", () => {
  it("段組みのメールの font-size:0 の外枠の中身を落とさない (返信で本文が消えた件)", () => {
    // MJML などが作るメールは、列のすき間を消すために外側の td に font-size:0 を付ける。
    const html = sanitizeHtml(
      `<table><tr><td style="font-size:0px;text-align:center"> <div style="display:inline-block"><p style="font-size:16px">左の列</p></div> <div style="display:inline-block;font-size:14px"><p>右の列</p></div></td></tr></table>`,
    );
    expect(html).toContain("左の列");
    expect(html).toContain("右の列");
    // 大きさ 0 のまま置かれた空白や文字は入れない。
    expect(
      sanitizeHtml(
        `<div style="font-size:0">見えない<span style="font-size:1.2em">これも</span></div><p>本文</p>`,
      ),
    ).toBe("<div></div><p>本文</p>");
  });

  it("隠したプレビュー文は落とし、max-height:0 は overflow:hidden のときだけ隠す", () => {
    expect(
      sanitizeHtml(
        `<div style="display:none;font-size:1px;max-height:0px;opacity:0;overflow:hidden">プレビュー</div><div style="max-height:0;overflow:hidden">隠す</div><div style="max-height:0">はみ出す</div><p>本文</p>`,
      ),
    ).toBe("<div>はみ出す</div><p>本文</p>");
  });

  it("許可した書式だけを残し、スクリプトや属性は落とす", () => {
    expect(
      sanitizeHtml(
        '<div onclick="x()">こんにちは <b style="color:red">太字</b><script>alert(1)</script><img src=x onerror=1></div>' +
          '<a href="javascript:alert(1)">危険</a><a href="https://example.com/?a=1&b=2" target="_blank">安全</a>' +
          "<font color=red><i>斜体</i></font>",
      ),
    ).toBe(
      "<div>こんにちは <b>太字</b></div>危険" +
        '<a href="https://example.com/?a=1&amp;b=2">安全</a><i>斜体</i>',
    );
  });

  it("引用には、相手のメールソフトでも分かる見た目を付ける", () => {
    expect(sanitizeHtml("<blockquote>引用</blockquote>")).toMatch(
      /^<blockquote style="[^"]*border-left[^"]*">引用<\/blockquote>$/,
    );
  });
});

describe("htmlToText", () => {
  it("行、空行、箇条書き、リンク、引用をテキストにする", () => {
    expect(
      htmlToText(
        "<div>佐藤さん</div><div><br></div><div>お世話に<b>なって</b>おります。<br>2 行目</div>" +
          '<ul><li>一つ目</li><li>二つ目</li></ul><div><a href="https://example.com">資料</a> と <a href="https://example.org">https://example.org</a></div>' +
          "<blockquote><div>元の本文</div><blockquote>さらに前</blockquote></blockquote>",
      ),
    ).toBe(
      [
        "佐藤さん",
        "",
        "お世話になっております。",
        "2 行目",
        "- 一つ目",
        "- 二つ目",
        "資料 (https://example.com) と https://example.org",
        "> 元の本文",
        ">> さらに前",
      ].join("\n"),
    );
  });

  it("見出し、表、整形済みの文をテキストにする", () => {
    expect(
      htmlToText(
        "<h2>見出し</h2><table><tbody><tr><td>品名</td><td>数量</td></tr><tr><td>りんご</td><td>3</td></tr></tbody></table>" +
          "<pre>1 行目\n  2 行目</pre>",
      ),
    ).toBe(
      ["見出し", "品名 数量", "りんご 3", "1 行目", "  2 行目"].join("\n"),
    );
  });
});

describe("書式の整形 (色・大きさ・インデント)", () => {
  const body =
    '<div style="margin-left: 40px; text-align: center;"><span style="color: rgb(220, 38, 38); background-color: rgb(254, 240, 138); font-size: x-large;">赤</span><strike>消</strike><font size="6" color="#2563eb">青</font></div>';

  it("作成画面で付けた書式 (rich) は残す", () => {
    expect(sanitizeHtml(body, { rich: true })).toBe(
      '<div style="margin-left:40px;text-align:center"><span style="color:rgb(220, 38, 38);background-color:rgb(254, 240, 138);font-size:x-large">赤</span><s>消</s><span style="font-size:xx-large;color:#2563eb">青</span></div>',
    );
  });

  it("引用する元のメールの色・大きさ・インデントは落とす", () => {
    expect(sanitizeHtml(body)).toBe(
      '<div style="text-align:center">赤<s>消</s>青</div>',
    );
  });

  it("段落 (p) には、相手のメールソフトでも段落のあいだが空くよう余白を書く", () => {
    expect(
      sanitizeHtml(
        '<p>一<br>二</p><p style="margin-left: 40px; text-align: center;">三</p>',
        { rich: true },
      ),
    ).toBe(
      `<p style="${PARAGRAPH_STYLE}">一<br>二</p><p style="${PARAGRAPH_STYLE};margin-left:40px;text-align:center">三</p>`,
    );
    // 引用する元のメールの段落には付けない (送るとき rich で整えたときに付く)。
    expect(sanitizeHtml("<p>一</p>")).toBe("<p>一</p>");
  });

  it("決まった形以外の値は落とす", () => {
    expect(
      sanitizeHtml(
        '<span style="color: url(x); font-size: 99px; margin-left: 9999px">a</span>',
        { rich: true },
      ),
    ).toBe("a");
  });

  it("テキストでは、番号とインデントを付ける", () => {
    expect(
      htmlToText(
        '<ol><li>一</li><li>二</li></ol><ul><li>点</li></ul><div style="margin-left:80px">下げ</div>',
      ),
    ).toBe("1. 一\n2. 二\n- 点\n        下げ");
  });
});

describe("テキストのみで書く", () => {
  it("行頭の > を引用に戻す", () => {
    expect(textToHtml("本文\n\n> 引用\n> > 二重\n戻る")).toBe(
      "<div>本文</div><div><br></div><blockquote><div>引用</div><blockquote><div>二重</div></blockquote></blockquote><div>戻る</div>",
    );
  });

  it("書式付きからテキストへ、テキストから書式付きへ変える", () => {
    const draft = {
      ...newDraft("a", "<b>署名</b>"),
      html: "<div><br></div><div><br></div><div data-signature=''><b>署名</b></div><blockquote><div>前のメール</div></blockquote>",
    };
    const plain = draftAsFormat(draft, "text");
    expect(plain.format).toBe("text");
    expect(plain.text).toBe("\n\n署名\n> 前のメール");
    const back = draftAsFormat(plain, "html");
    expect(back.format).toBe("html");
    expect(back.text).toBeUndefined();
    expect(back.html).toContain(
      "<blockquote><div>前のメール</div></blockquote>",
    );
  });

  it("失われる書式があるか", () => {
    expect(
      hasFormatting("<div>a</div><blockquote><div>b</div></blockquote>"),
    ).toBe(false);
    expect(hasFormatting("<div><b>a</b></div>")).toBe(true);
    expect(hasFormatting('<div style="text-align:center">a</div>')).toBe(true);
    expect(hasFormatting('<a href="https://example.com">a</a>')).toBe(true);
  });

  it("テキストの下書きは HTML を付けずに送り、保存では HTML も作る", () => {
    const draft = {
      ...newDraft("a"),
      format: "text" as const,
      text: "一\n> 二\n",
    };
    expect(draftBody(draft)).toEqual({ text: "一\n> 二", html: null });
    const input = draftSaveInput(draft, null);
    expect(input.format).toBe("text");
    expect(input.text).toBe("一\n> 二\n");
    expect(input.html).toBe(
      "<div>一</div><blockquote><div>二</div></blockquote>",
    );
  });

  it("テキストの署名を入れ替える", () => {
    expect(
      replaceTextSignature("本文\n\n旧署名", "旧署名", "<b>新</b>署名"),
    ).toBe("本文\n\n新署名");
    expect(replaceTextSignature("本文\n\n旧署名", "旧署名", null)).toBe("本文");
    expect(replaceTextSignature("本文", null, "署名")).toBe("本文\n\n署名");
    expect(replaceTextSignature("\n\n2026/1/1 a:\n> 引用", null, "署名")).toBe(
      "\n\n署名\n\n2026/1/1 a:\n> 引用",
    );
  });
});

describe("署名の電話リンク", () => {
  it("tel: のリンクを残し、誤って付いた https:// を外す", () => {
    const html = sanitizeHtml(
      '<p><a href="tel:0312345678">03-1234-5678</a> <a href="https://tel:09012345678">携帯</a> <a href="javascript:alert(1)">x</a></p>',
      { rich: true },
    );
    expect(html).toContain('<a href="tel:0312345678">03-1234-5678</a>');
    expect(html).toContain('<a href="tel:09012345678">携帯</a>');
    expect(html).not.toContain("https://tel:");
    expect(html).not.toContain("javascript:");
  });

  it("テキストの本文では、番号が同じなら行き先を添えない", () => {
    const text = htmlToText(
      '<p><a href="tel:0312345678">03-1234-5678</a></p><p><a href="tel:09012345678">携帯</a></p>',
    );
    expect(text).toContain("03-1234-5678");
    expect(text).not.toContain("03-1234-5678 (tel:");
    expect(text).toContain("携帯 (tel:09012345678)");
  });
});

describe("署名の電話リンク (送信と下書きの保存)", () => {
  const signature =
    '<p>Tel: <a href="https://tel:0312345678">03-1234-5678</a></p>';

  it("送る本文で https://tel: を tel: に直す", () => {
    const body = draftBody(newDraft("acc1", signature));
    expect(body.html).toContain('href="tel:0312345678"');
    expect(body.html).not.toContain("https://tel:");
  });

  it("保存する下書きでも直す", () => {
    const input = draftSaveInput(newDraft("acc1", signature), null);
    expect(input.html).toContain('href="tel:0312345678"');
    expect(input.html).not.toContain("https://tel:");
  });
});

describe("元のメールの見た目のまま引用する", () => {
  const newsletter = `<html><body bgcolor="#f4f4f4" style="color:#333333;font-family:'Hiragino Sans', Arial"><table width="600" cellpadding="0" cellspacing="0" align="center" bgcolor="#ffffff" style="position:absolute;z-index:99"><tr><td style="font-size:0;padding:20px 10px;background:#123456;color:#ffffff;border-bottom:1px solid #dddddd"><img src="https://example.com/logo.png" alt="ロゴ" width="200" style="display:block;border:0"><div style="font-size:16px;margin:-50px 0 0 0;background:url(https://evil.example/x.png);width:expression(alert(1))">お知らせ</div></td></tr></table><img src="https://example.com/open.gif" width="1" height="1"><img src="cid:sig@example" alt="署名"></body></html>`;

  it("色・背景色・表の幅・画像を残し、危ない指定は落とす", () => {
    const html = sanitizeHtml(newsletter, { original: true });
    // body の背景色・文字色・フォントは外側の目印の要素に移す。
    expect(html).toMatch(
      /^<div data-original="" style="background-color:#f4f4f4;color:#333333;font-family:'hiragino sans', arial">/,
    );
    expect(html).toContain(
      '<table width="600" cellpadding="0" cellspacing="0" bgcolor="#ffffff" align="center">',
    );
    expect(html).toContain("background-color:#123456");
    expect(html).toContain("border-bottom:1px solid #dddddd");
    expect(html).toContain(
      '<img src="https://example.com/logo.png" alt="ロゴ" width="200"',
    );
    expect(html).toContain("お知らせ");
    for (const unsafe of [
      "position",
      "z-index",
      "-50px",
      "url(",
      "expression",
    ]) {
      expect(html).not.toContain(unsafe);
    }
    // 埋め込み画像 (cid:) は返信に入らないので、説明の文字にする。
    expect(html).toContain("[画像: 署名]");
    expect(html).not.toContain("cid:");
  });

  it("外部の画像を表示していないメールでは、作成画面で読み込まず、送るときに戻す", () => {
    const html = sanitizeHtml(newsletter, {
      original: true,
      deferImages: true,
    });
    expect(html).toContain(
      '<img data-orbit-src="https://example.com/logo.png"',
    );
    expect(html).not.toContain(' src="https://example.com/logo.png"');
    // 作成画面で保存し直しても、後回しのまま残る。
    const saved = sanitizeHtml(`<div>返事</div>${html}`, { rich: true });
    expect(saved).toContain('data-orbit-src="https://example.com/logo.png"');
    expect(restoreDeferredImages(saved)).toContain(
      'src="https://example.com/logo.png"',
    );
    expect(restoreDeferredImages(saved)).not.toContain("data-orbit-src");
  });

  it("http の画像は、作成画面では読み込まない", () => {
    const html = sanitizeHtml('<img src="http://example.com/a.png" alt="a">', {
      original: true,
    });
    expect(html).toContain('data-orbit-src="http://example.com/a.png"');
  });

  it("作成画面で保存・送信するときも、引用の見た目を保つ (目印の外は今までどおり)", () => {
    const quoted = sanitizeHtml(newsletter, { original: true });
    const saved = sanitizeHtml(
      `<div style="width:900px;color:#ff0000">自分の文</div>${quoted}`,
      { rich: true },
    );
    expect(saved).toContain('<div style="color:#ff0000">自分の文</div>');
    expect(saved).toContain("background-color:#123456");
    expect(saved).toContain('<img src="https://example.com/logo.png"');
    // 保存し直しても変わらない。
    expect(sanitizeHtml(saved, { rich: true })).toBe(saved);
  });

  it("返信の下書きに、追跡用の画像を外して見た目のまま引用する", () => {
    const draft = buildDraftFrom(
      "reply",
      { ...original, bodyHtml: newsletter },
      accounts,
      [],
      { original: true, loadImages: true },
    );
    expect(draft.html).toContain("<blockquote");
    expect(draft.html).toContain("<div data-original=");
    expect(draft.html).toContain('src="https://example.com/logo.png"');
    expect(draft.html).not.toContain("open.gif");
    // オフなら今までどおり文字と簡単な書式だけ。
    const plain = buildDraftFrom(
      "reply",
      { ...original, bodyHtml: newsletter },
      accounts,
    );
    expect(plain.html).not.toContain("data-original");
    expect(plain.html).not.toContain("<img");
    expect(plain.html).toContain("[画像: ロゴ]");
  });

  it("送る本文では、後回しにした画像を読み込める形に戻す", () => {
    const draft = buildDraftFrom(
      "forward",
      { ...original, bodyHtml: newsletter },
      accounts,
      [],
      { original: true, loadImages: false },
    );
    expect(draft.html).toContain("data-orbit-src");
    const body = draftBody(draft);
    expect(body.html).toContain('src="https://example.com/logo.png"');
    expect(body.html).not.toContain("data-orbit-src");
  });
});

describe("withComposeRequest", () => {
  it("あて先・件名を入れ、本文は署名の前に入れる", () => {
    const draft = withComposeRequest(newDraft("acc", "<p>署名</p>"), {
      to: ["山田 <yamada@example.com>", "壊れた"],
      cc: ["b@example.com"],
      bcc: [],
      subject: "件名",
      body: "1 行目\r\n<2 行目>",
    });
    expect(draft.to).toEqual({
      list: [{ name: "山田", address: "yamada@example.com" }],
      text: "壊れた",
    });
    expect(draft.cc.list).toEqual([{ address: "b@example.com" }]);
    expect(draft.subject).toBe("件名");
    expect(
      draft.html.startsWith("<div>1 行目</div><div>&lt;2 行目&gt;</div>"),
    ).toBe(true);
    expect(draft.html).toContain("署名");
  });

  it("本文が無ければ書き始める場所はそのまま", () => {
    const base = newDraft("acc");
    expect(
      withComposeRequest(base, {
        to: [],
        cc: [],
        bcc: [],
        subject: "",
        body: "",
      }).html,
    ).toBe(base.html);
  });
});
