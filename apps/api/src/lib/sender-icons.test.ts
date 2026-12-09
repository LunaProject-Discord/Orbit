import { describe, expect, it } from "vitest";
import { OWNER_LEAF } from "./mark-certificate.fixtures.js";
import {
  acceptImage,
  createFetchBytes,
  type FetchBytes,
  fetchBimi,
  fetchBimiLogo,
  fetchFavicon,
  findIconLinks,
  gravatarHash,
  type IconDeps,
  isPersonalMailDomain,
  parseBimiRecord,
  sanitizeSvg,
  sniffImage,
} from "./sender-icons.js";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0]);
const LOGO =
  '<?xml version="1.0"?><svg xmlns="http://www.w3.org/2000/svg" version="1.2" baseProfile="tiny-ps" viewBox="0 0 10 10"><title>Example</title><rect width="10" height="10" fill="#f00"/></svg>';

function deps(
  pages: Record<string, Buffer | string>,
  txt: Record<string, string[][]> = {},
): IconDeps & { requested: string[] } {
  const requested: string[] = [];
  const fetchBytes: FetchBytes = async (url) => {
    requested.push(url);
    const body = pages[url];
    if (body === undefined) return null;
    return {
      contentType: "",
      body: typeof body === "string" ? Buffer.from(body) : body,
      url,
    };
  };
  return {
    requested,
    fetchBytes,
    resolveTxt: async (name) => {
      const records = txt[name];
      if (!records) {
        throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
      }
      return records;
    },
  };
}

describe("sniffImage", () => {
  it("中身から画像の種類を決める", () => {
    expect(sniffImage(PNG)).toBe("image/png");
    expect(sniffImage(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe(
      "image/jpeg",
    );
    expect(sniffImage(Buffer.from([0, 0, 1, 0, 1]))).toBe("image/x-icon");
    expect(sniffImage(Buffer.from(LOGO))).toBe("image/svg+xml");
    expect(sniffImage(Buffer.from("<html><body>"))).toBeNull();
  });
});

describe("sanitizeSvg", () => {
  it("スクリプト、外部の参照、イベントの属性を取り除く", () => {
    const svg = sanitizeSvg(
      '<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>alert(1)</script><foreignObject><div/></foreignObject><image href="https://tracker.example/a.png"/><use href="https://evil.example/x.svg#a"/><use href="#a"/><rect style="fill:url(https://evil.example/p)" fill="url(#g)" width="1"/><a href="javascript:alert(1)"><path d="M0 0"/></a></svg>',
    );
    expect(svg).not.toBeNull();
    expect(svg).not.toMatch(
      /script|onload|foreignObject|tracker|evil|javascript/i,
    );
    expect(svg).toContain('<use href="#a"');
    expect(svg).toContain('fill="url(#g)"');
  });

  it("実体の定義を含むもの、svg でないものは受け付けない", () => {
    expect(
      sanitizeSvg(
        '<!DOCTYPE svg [<!ENTITY a "aaaa">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>',
      ),
    ).toBeNull();
    expect(sanitizeSvg("<html></html>")).toBeNull();
  });

  it("BIMI のロゴはそのまま使える形で残す", () => {
    const svg = sanitizeSvg(LOGO);
    expect(svg).toContain("<rect");
    expect(svg).toContain('baseProfile="tiny-ps"');
  });
});

describe("parseBimiRecord", () => {
  it("l= と a= の https の URL を取り出す", () => {
    expect(
      parseBimiRecord([
        [
          "v=BIMI1; l=https://example.com/logo.svg; ",
          "a=https://example.com/vmc.pem",
        ],
      ]),
    ).toEqual({
      logo: "https://example.com/logo.svg",
      authority: "https://example.com/vmc.pem",
    });
  });

  it("空や http の URL は null、BIMI でないレコードは null", () => {
    expect(parseBimiRecord([["v=BIMI1; l=; a=;"]])).toEqual({
      logo: null,
      authority: null,
    });
    expect(
      parseBimiRecord([["v=BIMI1; l=http://example.com/l.svg"]])?.logo,
    ).toBeNull();
    expect(parseBimiRecord([["v=spf1 -all"]])).toBeNull();
  });
});

describe("fetchBimi", () => {
  it("組織のドメインのレコードの証明書を確かめ、中のロゴを無害化して返す", async () => {
    const d = deps(
      { "https://example.co.jp/vmc.pem": "PEM" },
      {
        "default._bimi.example.co.jp": [
          [
            "v=BIMI1; l=https://example.co.jp/logo.svg; a=https://example.co.jp/vmc.pem",
          ],
        ],
      },
    );
    const checked: string[] = [];
    d.verifyMark = async (pem, domain) => {
      checked.push(`${pem}@${domain}`);
      return LOGO.toString();
    };
    const image = await fetchBimi(d, "mail.example.co.jp");
    expect(checked).toEqual(["PEM@example.co.jp"]);
    expect(image && image !== "error" ? image.contentType : null).toBe(
      "image/svg+xml",
    );
    // l= のロゴは取りに行かない (証明書の中のロゴを使う)。
    expect(d.requested).toEqual(["https://example.co.jp/vmc.pem"]);
  });

  it("証明書を確かめられたときだけ、ロゴの持ち主とドメインを記録する", async () => {
    const make = () =>
      deps(
        { "https://example.co.jp/vmc.pem": OWNER_LEAF },
        {
          "default._bimi.example.co.jp": [
            ["v=BIMI1; l=; a=https://example.co.jp/vmc.pem"],
          ],
        },
      );
    const recorded: unknown[] = [];
    const d = make();
    d.verifyMark = async () => LOGO;
    d.recordMark = async (mark) => {
      recorded.push(mark);
    };
    await fetchBimi(d, "mail.example.co.jp");
    expect(recorded).toEqual([
      {
        domain: "example.co.jp",
        organization: "株式会社SBI証券, Inc.",
        markType: "Registered Mark",
      },
    ]);

    // 確かめられなかった証明書は記録しない。
    const bad = make();
    bad.verifyMark = async () => null;
    bad.recordMark = async (mark) => {
      recorded.push(mark);
    };
    await fetchBimi(bad, "mail.example.co.jp");
    expect(recorded).toHaveLength(1);

    // 記録に失敗しても、ロゴは返す。
    const broken = make();
    broken.verifyMark = async () => LOGO;
    broken.recordMark = async () => {
      throw new Error("db");
    };
    const image = await fetchBimi(broken, "mail.example.co.jp");
    expect(image && image !== "error" ? image.contentType : null).toBe(
      "image/svg+xml",
    );
  });

  it("証明書が無い、または確かめられなければ使わない", async () => {
    const d = deps(
      {
        "https://example.com/logo.svg": LOGO,
        "https://example.com/vmc.pem": "PEM",
      },
      {
        "default._bimi.example.com": [
          ["v=BIMI1; l=https://example.com/logo.svg"],
        ],
        "default._bimi.mark.example.com": [
          [
            "v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem",
          ],
        ],
      },
    );
    d.verifyMark = async () => null;
    expect(await fetchBimi(d, "example.com")).toBeNull();
    expect(await fetchBimi(d, "mark.example.com")).toBeNull();
    expect(d.requested).toEqual(["https://example.com/vmc.pem"]);
  });

  it("DNS の問い合わせに失敗したら error (短い間だけ覚える)", async () => {
    const d = deps({});
    d.resolveTxt = async () => {
      throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
    };
    expect(await fetchBimi(d, "example.com")).toBe("error");
  });
});

describe("fetchBimiLogo", () => {
  it("証明書の無いレコード (l= だけ) のロゴを、無害化して返す", async () => {
    const d = deps(
      {
        "https://example.com/logo.svg": LOGO.replace(
          "<title>",
          "<script>alert(1)</script><title>",
        ),
      },
      {
        "default._bimi.example.com": [
          ["v=BIMI1; l=https://example.com/logo.svg"],
        ],
      },
    );
    const image = await fetchBimiLogo(d, "mail.example.com");
    expect(image && image !== "error" ? image.contentType : null).toBe(
      "image/svg+xml",
    );
    expect(
      image && image !== "error" ? image.data.toString("utf8") : "",
    ).not.toContain("script");
  });

  it("証明書 (a=) のあるレコードや、SVG でないロゴ、http のロゴは使わない", async () => {
    const d = deps(
      {
        "https://example.com/logo.svg": LOGO,
        "https://png.example.net/logo.svg": PNG,
      },
      {
        "default._bimi.mark.example.com": [
          [
            "v=BIMI1; l=https://example.com/logo.svg; a=https://example.com/vmc.pem",
          ],
        ],
        "default._bimi.png.example.net": [
          ["v=BIMI1; l=https://png.example.net/logo.svg"],
        ],
        "default._bimi.http.example.org": [
          ["v=BIMI1; l=http://http.example.org/logo.svg"],
        ],
      },
    );
    expect(await fetchBimiLogo(d, "mark.example.com")).toBeNull();
    expect(await fetchBimiLogo(d, "png.example.net")).toBeNull();
    expect(await fetchBimiLogo(d, "http.example.org")).toBeNull();
    expect(d.requested).toEqual(["https://png.example.net/logo.svg"]);
  });
});

describe("findIconLinks", () => {
  it("大きいアイコンを先に並べ、相対 URL を解決する", () => {
    const html = `<head>
      <link rel="icon" href="/favicon-16.png" sizes="16x16">
      <link rel="apple-touch-icon" href="/apple.png">
      <link rel="shortcut icon" href="http://insecure.example/i.ico">
      <link href='/icon.svg' rel='icon' type='image/svg+xml'>
    </head>`;
    expect(findIconLinks(html, "https://www.example.com/")).toEqual([
      "https://www.example.com/icon.svg",
      "https://www.example.com/apple.png",
      "https://www.example.com/favicon-16.png",
    ]);
  });

  it("閉じないタグが大量に並んでいても、すぐに終わる", () => {
    const html = `${"<link ".repeat(80_000)}<linker href="/no.png" rel="icon"><link rel="icon" href="/ok.png">`;
    const started = performance.now();
    expect(findIconLinks(html, "https://www.example.com/")).toEqual([
      "https://www.example.com/ok.png",
    ]);
    expect(performance.now() - started).toBeLessThan(1000);
  });
});

describe("sanitizeSvg の url() の確認", () => {
  it("閉じない url( が大量に並んでいても、すぐに終わり、受け付けない値として落とす", () => {
    const value = "url(".repeat(60_000);
    const started = performance.now();
    const svg = sanitizeSvg(
      `<svg xmlns="http://www.w3.org/2000/svg"><rect fill="${value}" stroke="url(#a) url(#b)" width="1"/></svg>`,
    );
    expect(performance.now() - started).toBeLessThan(1000);
    expect(svg).not.toContain("url(url(");
    expect(svg).toContain('stroke="url(#a) url(#b)"');
  });
});

describe("fetchFavicon", () => {
  it("トップページのリンクから取り、無ければ /favicon.ico", async () => {
    const d = deps({
      "https://example.com/": '<link rel="icon" href="/a.png" sizes="64x64">',
      "https://example.com/a.png": PNG,
    });
    const image = await fetchFavicon(d, "example.com");
    expect(image && image !== "error" ? image.contentType : null).toBe(
      "image/png",
    );

    const fallback = deps({
      "https://example.org/": "<html></html>",
      "https://example.org/favicon.ico": Buffer.from([0, 0, 1, 0, 1, 0]),
    });
    const ico = await fetchFavicon(fallback, "example.org");
    expect(ico && ico !== "error" ? ico.contentType : null).toBe(
      "image/x-icon",
    );
  });

  it("www の無い名前につながらなくても、www のサイトから取る", async () => {
    // jrepoint.jp の形: 「example.jp」は接続を切られ、「www.example.jp」はトップページを
    // 断る (403) が、/favicon.ico は返す。
    const d = deps({
      "https://www.example.jp/favicon.ico": Buffer.from([0, 0, 1, 0, 1, 0]),
    });
    const inner = d.fetchBytes;
    d.fetchBytes = async (url, options) => {
      if (new URL(url).hostname === "example.jp") {
        d.requested.push(url);
        throw new TypeError("fetch failed");
      }
      return inner(url, options);
    };
    const image = await fetchFavicon(d, "example.jp");
    expect(image && image !== "error" ? image.contentType : null).toBe(
      "image/x-icon",
    );
    expect(d.requested).toEqual([
      "https://example.jp/",
      "https://example.jp/favicon.ico",
      "https://www.example.jp/",
      "https://www.example.jp/favicon.ico",
    ]);
  });

  it("どこからも取れず、通信の失敗があったときは error", async () => {
    const d = deps({});
    d.fetchBytes = async () => {
      throw new TypeError("fetch failed");
    };
    expect(await fetchFavicon(d, "example.jp")).toBe("error");
    expect(await fetchFavicon(deps({}), "example.jp")).toBeNull();
  });

  it("画像でない応答は使わない", async () => {
    const d = deps({
      "https://example.com/": "<html></html>",
      "https://example.com/favicon.ico": "<html>not found</html>",
    });
    expect(await fetchFavicon(d, "example.com")).toBeNull();
  });
});

describe("その他", () => {
  it("Gravatar のハッシュは小文字にしたアドレスの SHA-256", () => {
    expect(gravatarHash(" Test@Example.com ")).toBe(
      gravatarHash("test@example.com"),
    );
    expect(gravatarHash("test@example.com")).toHaveLength(64);
  });

  it("個人向けのメールサービスはファビコンを使わない", () => {
    expect(isPersonalMailDomain("gmail.com")).toBe(true);
    expect(isPersonalMailDomain("docomo.ne.jp")).toBe(true);
    expect(isPersonalMailDomain("example.co.jp")).toBe(false);
  });

  it("画像でないものは受け付けない", () => {
    expect(acceptImage(Buffer.from("hello world"))).toBeNull();
  });
});

describe("createFetchBytes", () => {
  const fetchImpl = (async (url: string | URL | Request) =>
    new Response(`body of ${String(url)}`, {
      status: 200,
    })) as typeof fetch;
  const fetchBytes = createFetchBytes({ allowPrivate: true, fetchImpl });
  const options = { maxBytes: 1024, accept: "*/*" };

  it("http は、失効リスト用に許したときだけ使う", async () => {
    expect(await fetchBytes("http://crl.example/a.crl", options)).toBeNull();
    expect(
      (
        await fetchBytes("http://crl.example/a.crl", {
          ...options,
          allowHttp: true,
        })
      )?.body.toString(),
    ).toBe("body of http://crl.example/a.crl");
    expect(
      await fetchBytes("http://crl.example:8080/a.crl", {
        ...options,
        allowHttp: true,
      }),
    ).toBeNull();
    expect(
      (await fetchBytes("https://example.com/a", options))?.body.toString(),
    ).toBe("body of https://example.com/a");
  });
});
