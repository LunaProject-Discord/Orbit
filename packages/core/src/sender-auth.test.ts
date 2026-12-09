import { describe, expect, it } from "vitest";
import {
  type AuthTrust,
  authExplanationMissing,
  authRecheckCandidate,
  authRecheckNeeded,
  checkSender,
  displayNameMismatch,
  ignoredAuthservId,
  internalCheckApplies,
  internalRecheckNeeded,
  isCurrentSenderCheck,
  isInternalSender,
  isTrustedAuthservId,
  organizationalDomain,
  parseAuthenticationResults,
  SENDER_CHECK_VERSION,
  selectAuthResults,
} from "./sender-auth.js";
import { brandOfficialDomains } from "./sender-brands.js";

describe("parseAuthenticationResults", () => {
  it("Gmail の形を読む (コメントと引用符を含む)", () => {
    const value =
      'mx.google.com; dkim=pass header.i=@example.com header.s=s1 header.b="ab;c"; spf=softfail (google.com: domain of transitioning x@example.org does not designate 192.0.2.1 as permitted sender) smtp.mailfrom=x@example.org; dmarc=pass (p=NONE sp=NONE dis=NONE) header.from=example.com';
    expect(parseAuthenticationResults(value)).toEqual({
      authservId: "mx.google.com",
      spf: { result: "softfail", domain: "example.org" },
      dkim: [{ result: "pass", domain: "example.com" }],
      dmarc: { result: "pass", domain: "example.com" },
      compauth: null,
    });
  });

  it("判定したサーバーを省いた Microsoft の形を読む", () => {
    const value =
      "spf=pass (sender IP is 192.0.2.1) smtp.mailfrom=example.com; dkim=pass (signature was verified) header.d=example.com;dmarc=pass action=none header.from=example.com;compauth=pass reason=100";
    expect(parseAuthenticationResults(value)).toEqual({
      authservId: "",
      spf: { result: "pass", domain: "example.com" },
      dkim: [{ result: "pass", domain: "example.com" }],
      dmarc: { result: "pass", domain: "example.com" },
      compauth: { result: "pass", domain: null },
    });
  });

  it("DKIM の署名が複数あれば、すべて読む", () => {
    const result = parseAuthenticationResults(
      "mx.example; dkim=pass header.d=example.com; dkim=fail header.d=esp.example; dkim/1=neutral header.i=@x.example",
    );
    expect(result?.dkim).toEqual([
      { result: "pass", domain: "example.com" },
      { result: "fail", domain: "esp.example" },
      { result: "neutral", domain: "x.example" },
    ]);
  });

  it("結果の無いものや空は null か空の結果", () => {
    expect(parseAuthenticationResults(undefined)).toBeNull();
    expect(parseAuthenticationResults("")).toBeNull();
    expect(parseAuthenticationResults("mx.example; none")).toEqual({
      authservId: "mx.example",
      spf: null,
      dkim: [],
      dmarc: null,
      compauth: null,
    });
  });
});

describe("organizationalDomain", () => {
  it("公開サフィックスを考えて組織のドメインにする", () => {
    expect(organizationalDomain("mail.example.co.jp")).toBe("example.co.jp");
    expect(organizationalDomain("a.b.example.com")).toBe("example.com");
    expect(organizationalDomain("example.com")).toBe("example.com");
  });
});

describe("displayNameMismatch", () => {
  it("会社名を名乗っているのに別のドメインなら、その名前を返す", () => {
    expect(
      displayNameMismatch("Amazon.co.jp", "info@amaz0n-secure.example"),
    ).toBe("amazon.co.jp");
    expect(displayNameMismatch("Amazon", "info@amaz0n-secure.example")).toBe(
      "Amazon",
    );
    expect(displayNameMismatch("楽天カード", "card@rakuten-info.example")).toBe(
      "楽天",
    );
    expect(
      displayNameMismatch("ＡＰＰＬＥ サポート", "x@support.example"),
    ).toBe("Apple");
  });

  it("本物のドメイン (サブドメインを含む) なら食い違いにしない", () => {
    expect(
      displayNameMismatch("Amazon.co.jp", "store-news@amazon.co.jp"),
    ).toBeNull();
    expect(
      displayNameMismatch("楽天市場", "info@emagazine.rakuten.co.jp"),
    ).toBeNull();
    expect(displayNameMismatch("GitHub", "noreply@github.com")).toBeNull();
  });

  it("英字の名前は単語として一致したときだけ当てはめる", () => {
    expect(
      displayNameMismatch("Pineapple Studio", "a@pine.example"),
    ).toBeNull();
    expect(displayNameMismatch("佐藤 美咲", "misaki@example.com")).toBeNull();
  });

  it("表示名の中のアドレスが別のドメインなら食い違い", () => {
    expect(displayNameMismatch("support@bank.example", "x@phish.example")).toBe(
      "support@bank.example",
    );
    expect(
      displayNameMismatch("support@example.com", "support@mail.example.com"),
    ).toBeNull();
    // ドメインとして成り立たないもの (Next.js など) は比べない。
    expect(
      displayNameMismatch("Next.js Weekly", "news@weekly.example"),
    ).toBeNull();
  });
});

describe("checkSender", () => {
  const from = { name: "Example", address: "news@example.com" };

  it("DMARC に合格し、ドメインが一致すれば確認済み", () => {
    const auth = parseAuthenticationResults(
      "mx.example; dmarc=pass header.from=example.com",
    );
    expect(checkSender(from, auth)).toEqual({
      verified: true,
      warnings: [],
      claimed: null,
      version: SENDER_CHECK_VERSION,
    });
  });

  it("合格したドメインが差出人と違えば、確認済みにしない", () => {
    const auth = parseAuthenticationResults(
      "mx.example; dmarc=pass header.from=other.example",
    );
    expect(checkSender(from, auth).verified).toBe(false);
  });

  it("サブドメインの差出人で、header.from が組織のドメインなら確認済み (Gmail)", () => {
    const auth = parseAuthenticationResults(
      "mx.google.com; dkim=pass header.i=@e.stripe.com; spf=pass smtp.mailfrom=bounce@potomac1050.mktomail.com; dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=stripe.com",
    );
    const check = checkSender(
      { name: "Stripe", address: "updates@e.stripe.com" },
      auth,
    );
    expect(check.verified).toBe(true);
    expect(check.warnings).toEqual([]);
  });

  it("header.from が差出人の組織のドメインより上 (公開の末尾) なら確認済みにしない", () => {
    const auth = parseAuthenticationResults(
      "mx.example; dmarc=pass header.from=co.jp",
    );
    expect(checkSender({ address: "news@example.co.jp" }, auth).verified).toBe(
      false,
    );
  });

  it("header.from が差出人の親でない別の組織なら確認済みにしない", () => {
    const auth = parseAuthenticationResults(
      "mx.example; dmarc=pass header.from=stripe.com",
    );
    expect(
      checkSender({ address: "updates@e.stripe.com.evil.example" }, auth)
        .verified,
    ).toBe(false);
  });

  it("DMARC に不合格なら警告", () => {
    const auth = parseAuthenticationResults(
      "mx.example; dmarc=fail header.from=example.com",
    );
    expect(checkSender(from, auth).warnings).toEqual(["dmarc_fail"]);
  });

  it("どの認証にも合格していなければ、認証なしの注意", () => {
    expect(
      checkSender(
        from,
        parseAuthenticationResults(
          "mx.example; spf=none smtp.mailfrom=example.com; dkim=none",
        ),
      ).warnings,
    ).toEqual(["no_auth"]);
    // どれか 1 つでも合格していれば付けない。
    expect(
      checkSender(
        from,
        parseAuthenticationResults(
          "mx.example; spf=pass smtp.mailfrom=bounce.example.net; dkim=none",
        ),
      ).warnings,
    ).toEqual([]);
    // 判定サーバーの結果が無ければ、分からないので付けない。
    expect(checkSender(from, null).warnings).toEqual([]);
  });

  it("DMARC が無く、SPF に失敗し DKIM にも合格していなければ警告", () => {
    expect(
      checkSender(
        from,
        parseAuthenticationResults(
          "mx.example; spf=fail smtp.mailfrom=example.com",
        ),
      ).warnings,
    ).toEqual(["auth_fail"]);
    expect(
      checkSender(
        from,
        parseAuthenticationResults(
          "mx.example; spf=fail smtp.mailfrom=example.com; dkim=pass header.d=example.com",
        ),
      ).warnings,
    ).toEqual([]);
  });

  it("認証結果が無くても、表示名の食い違いは調べる", () => {
    expect(
      checkSender({ name: "PayPal", address: "service@pay-pal.example" }, null),
    ).toEqual({
      verified: false,
      warnings: ["name_mismatch"],
      claimed: "PayPal",
      claimedDomains: ["paypal.com", "paypal.jp", "paypal.co.jp"],
      version: SENDER_CHECK_VERSION,
    });
  });

  it("DMARC の合格に header.from が無ければ、確認済みにしない", () => {
    const auth = parseAuthenticationResults("mx.google.com; dmarc=pass");
    expect(checkSender(from, auth).verified).toBe(false);
  });

  it("版の無い (古い決まりで作った) 結果は、いまの結果として使わない", () => {
    expect(isCurrentSenderCheck(checkSender(from, null))).toBe(true);
    expect(
      isCurrentSenderCheck({ verified: true, warnings: [], claimed: null }),
    ).toBe(false);
    expect(isCurrentSenderCheck(null)).toBe(false);
  });
});

describe("信頼する判定サーバー", () => {
  const gmail: AuthTrust = { provider: "gmail", host: "imap.gmail.com" };
  const microsoft: AuthTrust = { provider: "microsoft", host: null };
  const icloud: AuthTrust = { provider: "icloud", host: "imap.mail.me.com" };
  const generic: AuthTrust = { provider: "generic", host: "imap.example.net" };
  const from = { address: "suzuki@example.com" };
  const pass =
    "dkim=pass header.d=example.com; dmarc=pass header.from=example.com";

  it("アカウントごとに信頼する名前", () => {
    expect(isTrustedAuthservId(gmail, "mx.google.com")).toBe(true);
    expect(isTrustedAuthservId(gmail, "mx.google.com.evil.example")).toBe(
      false,
    );
    expect(isTrustedAuthservId(gmail, "")).toBe(false);
    expect(isTrustedAuthservId(microsoft, "")).toBe(true);
    expect(isTrustedAuthservId(microsoft, "x.eurprd01.prod.outlook.com")).toBe(
      true,
    );
    expect(isTrustedAuthservId(microsoft, "mx.microsoft.com")).toBe(true);
    expect(
      isTrustedAuthservId(microsoft, "mx.microsoft.com.evil.example"),
    ).toBe(false);
    expect(isTrustedAuthservId(microsoft, "mx.google.com")).toBe(false);
    // ドコモメールは受信が *.spmode.ne.jp、判定サーバーが docomo.ne.jp。
    const docomo: AuthTrust = {
      provider: "generic",
      host: "imap2.spmode.ne.jp",
    };
    expect(isTrustedAuthservId(docomo, "docomo.ne.jp")).toBe(true);
    expect(isTrustedAuthservId(docomo, "mx.spmode.ne.jp")).toBe(true);
    expect(isTrustedAuthservId(docomo, "docomo.ne.jp.evil.example")).toBe(
      false,
    );
    expect(isTrustedAuthservId(generic, "docomo.ne.jp")).toBe(false);
    expect(isTrustedAuthservId(icloud, "dmarc.icloud.com")).toBe(true);
    expect(isTrustedAuthservId(icloud, "icloud.com.evil.example")).toBe(false);
    expect(isTrustedAuthservId(generic, "mx.example.net")).toBe(true);
    expect(isTrustedAuthservId(generic, "mx.small.example")).toBe(false);
    expect(isTrustedAuthservId(generic, "")).toBe(false);
    // 受信ホストが IP アドレスや公開サフィックスの下に無い名前なら、何も信頼しない。
    expect(
      isTrustedAuthservId({ provider: "generic", host: "192.0.2.1" }, "x"),
    ).toBe(false);
    expect(
      isTrustedAuthservId(
        { provider: "generic", host: "localhost" },
        "localhost",
      ),
    ).toBe(false);
    // 一般の設定で足した Gmail は Gmail として扱う。
    expect(
      isTrustedAuthservId(
        { provider: "generic", host: "imap.gmail.com" },
        "mx.google.com",
      ),
    ).toBe(true);
    expect(isTrustedAuthservId(null, "mx.google.com")).toBe(false);
  });

  it("受信サーバーが付けない一般のサーバーでは、差出人が書いた偽のヘッダーを使わない", () => {
    const forged = `mx.small.example; ${pass}`;
    expect(selectAuthResults([forged], generic)).toBeNull();
    expect(checkSender(from, selectAuthResults([forged], generic))).toEqual({
      verified: false,
      warnings: [],
      claimed: null,
      version: SENDER_CHECK_VERSION,
    });
    // 受信ホストと同じ組織の名前なら使う。
    expect(
      checkSender(from, selectAuthResults([`mx.example.net; ${pass}`], generic))
        .verified,
    ).toBe(true);
  });

  it("いちばん上が信頼しない名前なら、下の信頼する名前も使わない", () => {
    const values = [`mx.small.example; ${pass}`, `mx.google.com; ${pass}`];
    expect(selectAuthResults(values, gmail)).toBeNull();
  });

  it("信頼する結果が無いときだけ、いちばん上の信頼しない判定サーバーの名前を返す", () => {
    expect(
      ignoredAuthservId(
        [`mx.small.example; ${pass}`, `mx.google.com; ${pass}`],
        gmail,
      ),
    ).toBe("mx.small.example");
    expect(ignoredAuthservId([`mx.google.com; ${pass}`], gmail)).toBeNull();
    expect(ignoredAuthservId([], gmail)).toBeNull();
    // 名前の無いヘッダー (Microsoft 以外では信頼しない) は空文字。
    expect(ignoredAuthservId([pass], gmail)).toBe("");
  });

  it("Outlook.com の判定 (名前の後ろに版の数字) を読み、信頼する", () => {
    const values = [
      "mx.microsoft.com 1; spf=pass smtp.mailfrom=example.com; dkim=pass header.d=example.com; dmarc=pass action=none header.from=example.com",
    ];
    const results = selectAuthResults(values, microsoft);
    expect(results?.authservId).toBe("mx.microsoft.com");
    expect(checkSender(from, results).verified).toBe(true);
  });

  it("信頼しなかった判定サーバーを、いまは信頼するなら取り直す", () => {
    const base = { verified: false, warnings: [], claimed: null, version: 2 };
    const ignored = { ...base, ignoredAuthservId: "mx.microsoft.com" };
    expect(authRecheckCandidate(ignored, null)).toBe(true);
    expect(authRecheckNeeded(ignored, null, microsoft)).toBe(true);
    expect(authRecheckNeeded(ignored, null, gmail)).toBe(false);
    expect(
      authRecheckNeeded({ ...base, ignoredAuthservId: null }, null, microsoft),
    ).toBe(false);
    expect(
      authRecheckCandidate({ ...base, ignoredAuthservId: null }, null),
    ).toBe(false);
    // 理由が未記録なら、アカウントにかかわらず取り直す。
    expect(authRecheckNeeded(base, null, gmail)).toBe(true);
  });

  it("判定結果が無く、理由を記録する前に判定したメールを見分ける", () => {
    const base = { verified: false, warnings: [], claimed: null, version: 2 };
    expect(authExplanationMissing(base, null)).toBe(true);
    expect(
      authExplanationMissing({ ...base, ignoredAuthservId: null }, null),
    ).toBe(false);
    expect(authExplanationMissing({ ...base, version: 1 }, null)).toBe(false);
    expect(
      authExplanationMissing(
        base,
        selectAuthResults([`mx.google.com; ${pass}`], gmail),
      ),
    ).toBe(false);
  });

  it("同じ名前の 2 本目 (偽物の可能性) は使わず、上の本物を使う", () => {
    const values = [
      "mx.google.com; dmarc=fail header.from=example.com",
      `mx.google.com; ${pass}`,
    ];
    const results = selectAuthResults(values, gmail);
    expect(results?.dmarc).toEqual({ result: "fail", domain: "example.com" });
    expect(checkSender(from, results).warnings).toEqual(["dmarc_fail"]);
  });

  it("iCloud の方式ごとに分かれたヘッダーをまとめる", () => {
    const values = [
      "bimi.icloud.com; bimi=skipped reason=insufficient dmarc",
      "dmarc.icloud.com; dmarc=fail header.from=example.com",
      "dkim-verifier.icloud.com; dkim=none",
      "spf.icloud.com; spf=fail smtp.mailfrom=example.com",
      // iCloud のヘッダーの下に差出人が書いた偽物。
      `dmarc.icloud.com; ${pass}`,
    ];
    const results = selectAuthResults(values, icloud);
    expect(results).toMatchObject({
      authservId: "bimi.icloud.com",
      dmarc: { result: "fail", domain: "example.com" },
      spf: { result: "fail", domain: "example.com" },
      dkim: [{ result: "none", domain: null }],
    });
    expect(checkSender(from, results).warnings).toEqual(["dmarc_fail"]);
    expect(
      checkSender(
        from,
        selectAuthResults(
          [
            "bimi.icloud.com; bimi=pass",
            "dmarc.icloud.com; dmarc=pass header.from=example.com",
          ],
          icloud,
        ),
      ).verified,
    ).toBe(true);
  });

  it("Microsoft の名前を省いた形は、いちばん上の 1 本だけ", () => {
    const values = [
      "spf=fail smtp.mailfrom=example.com; dmarc=fail header.from=example.com",
      `spf=pass smtp.mailfrom=example.com; ${pass}`,
    ];
    expect(selectAuthResults(values, microsoft)?.dmarc?.result).toBe("fail");
  });
});

describe("brandOfficialDomains", () => {
  it("会社やサービスの名前なら公式のドメインを、それ以外なら null を返す", () => {
    expect(displayNameMismatch("e－Tax", "noreply@hnvppr.tw-apacs.com")).toBe(
      "国税庁",
    );
    expect(brandOfficialDomains("国税庁")).toEqual([
      "nta.go.jp",
      "e-tax.nta.go.jp",
    ]);
    expect(brandOfficialDomains("example.com")).toBeNull();
    expect(brandOfficialDomains(null)).toBeNull();
  });
});

describe("組織内のメール", () => {
  const trust = {
    provider: "microsoft" as const,
    host: null,
    address: "yuto@corp.example.jp",
  };
  const colleague = { name: "丹波", address: "tanba@corp.example.jp" };
  const noAuth = parseAuthenticationResults(
    "mx.microsoft.com 1; spf=none; dkim=none; dmarc=none header.from=corp.example.jp",
  );

  it("同じドメインの差出人で AuthAs が Internal なら組織内", () => {
    expect(isInternalSender(colleague, trust, ["Internal"])).toBe(true);
    expect(isInternalSender(colleague, trust, [" internal "])).toBe(true);
    // Exchange Online の IMAP で受け取るアカウントも同じ。
    expect(
      isInternalSender(
        colleague,
        { ...trust, provider: "generic", host: "outlook.office365.com" },
        ["Internal"],
      ),
    ).toBe(true);
  });

  it("ヘッダーが無い・Anonymous・値が混ざっているときは組織内にしない", () => {
    expect(isInternalSender(colleague, trust, [])).toBe(false);
    expect(isInternalSender(colleague, trust, ["Anonymous"])).toBe(false);
    expect(isInternalSender(colleague, trust, ["Internal", "Anonymous"])).toBe(
      false,
    );
  });

  it("差出人のドメインがアカウントと違えば組織内にしない", () => {
    for (const address of [
      "ceo@other.example.com",
      "ceo@sub.corp.example.jp",
      "ceo@example.jp",
    ]) {
      expect(internalCheckApplies({ address }, trust)).toBe(false);
      expect(isInternalSender({ address }, trust, ["Internal"])).toBe(false);
    }
  });

  it("Microsoft 以外のアカウントでは、ヘッダーがあっても組織内にしない", () => {
    for (const other of [
      { provider: "gmail" as const, host: "imap.gmail.com" },
      { provider: "generic" as const, host: "imap.corp.example.jp" },
      { provider: "icloud" as const, host: null },
    ]) {
      const account = { ...other, address: trust.address };
      expect(internalCheckApplies(colleague, account)).toBe(false);
      expect(isInternalSender(colleague, account, ["Internal"])).toBe(false);
    }
    // アカウントのアドレスが分からないときも。
    expect(
      isInternalSender(colleague, { provider: "microsoft", host: null }, [
        "Internal",
      ]),
    ).toBe(false);
  });

  it("個人向けの Outlook.com のアカウントでは組織内にしない", () => {
    for (const domain of ["outlook.jp", "outlook.com", "hotmail.co.jp"]) {
      const account = { ...trust, address: `me@${domain}` };
      const sender = { address: `someone@${domain}` };
      // 調べる対象ではある (結果を記録して、取り直しを一度で済ませる)。
      expect(internalCheckApplies(sender, account)).toBe(true);
      expect(isInternalSender(sender, account, ["Internal"])).toBe(false);
    }
  });

  it("組織内なら、認証が無くても注意を付けない", () => {
    expect(checkSender(colleague, noAuth).warnings).toEqual(["no_auth"]);
    const internal = checkSender(colleague, noAuth, true);
    expect(internal.warnings).toEqual([]);
    expect(internal.internal).toBe(true);
    expect(internal.verified).toBe(false);
    // 判定結果そのものが無いときも、組織内として記録する。
    expect(checkSender(colleague, null, true)).toMatchObject({
      warnings: [],
      internal: true,
    });
    // 調べて組織内でなかったときは、これまでどおり注意を付け、調べたことを残す。
    expect(checkSender(colleague, noAuth, false)).toMatchObject({
      warnings: ["no_auth"],
      internal: false,
    });
    // 調べる対象でないメールには記録しない。
    expect(checkSender(colleague, noAuth)).not.toHaveProperty("internal");
  });

  it("組織内でも、認証に不合格なら注意を出し、組織内として扱わない", () => {
    const dmarcFail = parseAuthenticationResults(
      "spf=fail smtp.mailfrom=corp.example.jp; dkim=none; dmarc=fail header.from=corp.example.jp; compauth=fail reason=000",
    );
    expect(checkSender(colleague, dmarcFail, true)).toMatchObject({
      warnings: ["dmarc_fail"],
      internal: false,
    });
    const compauthFail = parseAuthenticationResults(
      "spf=none; dkim=none; dmarc=none; compauth=fail reason=001",
    );
    expect(checkSender(colleague, compauthFail, true)).toMatchObject({
      warnings: ["auth_fail"],
      internal: false,
    });
  });

  it("組織内でも、名前の食い違いの注意は出す", () => {
    const check = checkSender(
      { name: "Amazon", address: "tanba@corp.example.jp" },
      noAuth,
      true,
    );
    expect(check.warnings).toEqual(["name_mismatch"]);
  });

  it("まだ調べていないメールだけを取り直す", () => {
    const base = {
      verified: false,
      warnings: ["no_auth" as const],
      claimed: null,
      version: 2,
    };
    expect(internalRecheckNeeded(base, trust, colleague)).toBe(true);
    expect(authRecheckNeeded(base, noAuth, trust, colleague)).toBe(true);
    // 差出人を渡さない呼び出しでは取り直さない。
    expect(authRecheckNeeded(base, noAuth, trust)).toBe(false);
    // 調べ終えたもの、確認済み・不合格のもの、対象でないものは取り直さない。
    expect(
      internalRecheckNeeded({ ...base, internal: false }, trust, colleague),
    ).toBe(false);
    expect(
      internalRecheckNeeded({ ...base, internal: true }, trust, colleague),
    ).toBe(false);
    expect(
      internalRecheckNeeded(
        { ...base, verified: true, warnings: [] },
        trust,
        colleague,
      ),
    ).toBe(false);
    expect(
      internalRecheckNeeded(
        { ...base, warnings: ["dmarc_fail"] },
        trust,
        colleague,
      ),
    ).toBe(false);
    expect(
      internalRecheckNeeded(base, trust, { address: "a@other.example.com" }),
    ).toBe(false);
    expect(
      internalRecheckNeeded({ ...base, version: 1 }, trust, colleague),
    ).toBe(false);
  });
});
