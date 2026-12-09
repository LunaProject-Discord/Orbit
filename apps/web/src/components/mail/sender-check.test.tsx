// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

let iconSource: "bimi" | "bimi-logo" | "favicon" = "favicon";
const photoRequests: string[] = [];
const iconRequests: string[] = [];
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchAccountPhoto: vi.fn(async (id: string) => {
    photoRequests.push(id);
    return new Blob(["photo"], { type: "image/jpeg" });
  }),
  fetchSenderIcon: vi.fn(async (address: string) => {
    iconRequests.push(address);
    return { blob: new Blob(["x"]), source: iconSource, hash: null };
  }),
  // サーバーが覚えていないことにして、1 件ずつ取りに行かせる。
  fetchSenderIconsBatch: vi.fn(async (items: unknown[]) =>
    items.map(() => ({ status: "unknown" })),
  ),
}));

const {
  AuthResultsRows,
  SenderWarningBanner,
  SenderWarningMark,
  VerifiedSenderMark,
} = await import("./sender-check");
const { SenderAvatar } = await import("./sender-avatar");
const { setKnownAccounts } = await import("@/lib/account-photo");

(
  globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const passed = { verified: true, warnings: [], claimed: null, version: 2 };

async function render(node: React.ReactNode) {
  const container = document.createElement("div");
  const root = createRoot(container);
  await act(async () => {
    root.render(node);
  });
  for (let i = 0; i < 5; i++) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
  return { container, root };
}

describe("送信元の印", () => {
  it("DMARC に合格しただけでは、緑の印も注意の印も出さない", async () => {
    iconSource = "favicon";
    const { container, root } = await render(
      <>
        <VerifiedSenderMark
          address={{ name: "Shop", address: "news@shop.example.com" }}
          check={passed}
          iconShown
        />
        <SenderWarningMark check={passed} />
      </>,
    );
    expect(container.querySelector("[role=img]")).toBeNull();
    act(() => root.unmount());
  });

  it("BIMI のロゴを証明書で確かめられたときだけ、緑の印を出す", async () => {
    iconSource = "bimi";
    const { container, root } = await render(
      <VerifiedSenderMark
        address={{ name: "Bank", address: "info@bank.example.com" }}
        check={passed}
        iconShown
      />,
    );
    expect(
      container.querySelector("[role=img]")?.getAttribute("aria-label"),
    ).toContain("BIMI");
    act(() => root.unmount());
  });

  it("認証が無ければ注意の印を出す", async () => {
    const { container, root } = await render(
      <SenderWarningMark
        check={{
          verified: false,
          warnings: ["no_auth"],
          claimed: null,
          version: 2,
        }}
      />,
    );
    expect(
      container.querySelector("[role=img]")?.getAttribute("aria-label"),
    ).toBe("送信元の認証がありません");
    act(() => root.unmount());
  });

  it("アイコンの右下に、BIMI なら緑の盾、注意があれば印を重ねる (合格だけなら何も重ねない)", async () => {
    const badge = async (
      source: "bimi" | "bimi-logo" | "favicon",
      check: Parameters<typeof SenderAvatar>[0]["check"],
      address: string,
    ) => {
      iconSource = source;
      const { container, root } = await render(
        <SenderAvatar address={{ address }} check={check} badge />,
      );
      const value = container
        .querySelector("[data-slot=sender-avatar-badge]")
        ?.getAttribute("data-badge");
      act(() => root.unmount());
      return value ?? null;
    };
    expect(await badge("bimi", passed, "a@logo.example.com")).toBe("bimi");
    expect(await badge("favicon", passed, "a@plain.example.com")).toBeNull();
    // 証明書の無い BIMI のロゴは、アイコンとしてだけ使い、緑の盾は出さない。
    expect(await badge("bimi-logo", passed, "a@nocert.example.com")).toBeNull();
    expect(
      await badge(
        "favicon",
        {
          verified: false,
          warnings: ["dmarc_fail"],
          claimed: null,
          version: 2,
        },
        "a@spoof.example.com",
      ),
    ).toBe("warning");
  });

  it("詳細には、合格のときも DMARC・SPF・DKIM の結果を並べ、無いものは結果なしと出す", async () => {
    iconSource = "favicon";
    const { container, root } = await render(
      <dl>
        <AuthResultsRows
          auth={{
            authservId: "mx.google.com",
            spf: { result: "pass", domain: "example.com" },
            dkim: [],
            dmarc: { result: "pass", domain: "example.com" },
            compauth: null,
          }}
          check={passed}
          from={{ address: "news@example.com" }}
          iconShown
        />
      </dl>,
    );
    const text = container.querySelector(
      "[data-slot=auth-methods]",
    )?.textContent;
    expect(text).toContain("DMARC合格 (example.com)");
    expect(text).toContain("SPF合格 (example.com)");
    expect(text).toContain("DKIM結果なし");
    act(() => root.unmount());
  });

  it("判定結果が無いメールでも、送信元の確認の行を出す", async () => {
    const { container, root } = await render(
      <dl>
        <AuthResultsRows
          auth={null}
          check={{ verified: false, warnings: [], claimed: null, version: 2 }}
          from={{ address: "a@example.com" }}
          iconShown
        />
      </dl>,
    );
    expect(container.textContent).toContain(
      "受信サーバーの判定結果がありません",
    );
    act(() => root.unmount());
  });

  it("組織内のメールは、認証が無くても注意を出さず「組織内のメール」と出す", async () => {
    iconSource = "favicon";
    const check = {
      verified: false,
      warnings: [],
      claimed: null,
      version: 2,
      internal: true,
    };
    const from = { name: "丹波", address: "tanba@corp.example.jp" };
    const { container, root } = await render(
      <>
        <SenderWarningMark check={check} />
        <SenderWarningBanner check={check} from={from} />
        <SenderAvatar address={from} check={check} badge />
        <dl>
          <AuthResultsRows
            auth={{
              authservId: "mx.microsoft.com",
              spf: null,
              dkim: [],
              dmarc: { result: "none", domain: "corp.example.jp" },
              compauth: null,
            }}
            check={check}
            from={from}
            iconShown
          />
        </dl>
      </>,
    );
    expect(container.querySelector("[data-slot=sender-warning]")).toBeNull();
    expect(
      container.querySelector("[data-slot=sender-avatar-badge]"),
    ).toBeNull();
    const rows = container.querySelector("[data-slot=auth-results]");
    expect(rows?.textContent).toContain("組織内のメール");
    expect(rows?.textContent).not.toContain("認証がありません");
    expect(
      container.querySelector("[data-slot=auth-internal]")?.textContent,
    ).toContain("corp.example.jp");
    act(() => root.unmount());
  });

  it("信頼していない判定サーバーの結果だけがあれば、その名前を出す", async () => {
    const { container, root } = await render(
      <dl>
        <AuthResultsRows
          auth={null}
          check={{
            verified: false,
            warnings: [],
            claimed: null,
            version: 2,
            ignoredAuthservId: "mx.other.example",
          }}
          from={{ address: "a@example.com" }}
          iconShown
        />
      </dl>,
    );
    expect(container.textContent).toContain(
      "信頼していない判定サーバー (mx.other.example) の結果は使っていません",
    );
    act(() => root.unmount());
  });

  it("自分が送ったメールで判定結果が無ければ、行を出さない", async () => {
    const { container, root } = await render(
      <dl>
        <AuthResultsRows
          auth={null}
          check={{ verified: false, warnings: [], claimed: null, version: 2 }}
          from={{ address: "me@example.com" }}
          iconShown
          own
        />
      </dl>,
    );
    expect(container.textContent).not.toContain("送信元の確認");
    act(() => root.unmount());
  });

  it("名前を装ったメールは、認証に合格していても、名乗っている相手のものではないと出す", async () => {
    iconSource = "favicon";
    const check = {
      verified: true,
      warnings: ["name_mismatch" as const],
      claimed: "国税庁",
      version: 2,
    };
    const from = { name: "e－Tax", address: "noreply@hnvppr.tw-apacs.com" };
    const { container, root } = await render(
      <>
        <dl>
          <AuthResultsRows
            auth={{
              authservId: "docomo.ne.jp",
              spf: { result: "pass", domain: "hnvppr.tw-apacs.com" },
              dkim: [{ result: "pass", domain: "hnvppr.tw-apacs.com" }],
              dmarc: { result: "pass", domain: "hnvppr.tw-apacs.com" },
              compauth: null,
            }}
            check={check}
            from={from}
            iconShown
          />
        </dl>
        <SenderWarningBanner check={check} from={from} />
      </>,
    );
    const text = container.textContent ?? "";
    expect(text).toContain(
      "送信元のドメイン (hnvppr.tw-apacs.com) は確認できましたが、国税庁のものではありません",
    );
    expect(text).not.toContain("確認の結果が足りません");
    expect(
      container.querySelector("[data-slot=sender-warning]")?.textContent,
    ).toContain(
      "名前は「e－Tax」(国税庁) ですが、アドレスのドメイン (hnvppr.tw-apacs.com) は国税庁のもの (nta.go.jp など) ではありません。",
    );
    act(() => root.unmount());
  });

  it("サーバーが新しい一覧で判定した名前は、結果に残した公式のドメインで説明する", async () => {
    // アプリに組み込んだ一覧には無い名前。
    const check = {
      verified: false,
      warnings: ["name_mismatch" as const],
      claimed: "Example Shop",
      claimedDomains: ["shop.example.com", "example.co.jp"],
      version: 2,
    };
    const { container, root } = await render(
      <SenderWarningBanner
        check={check}
        from={{ name: "Example Shop", address: "info@evil.example.net" }}
      />,
    );
    expect(container.textContent).toContain(
      "名前は「Example Shop」ですが、アドレスのドメイン (evil.example.net) はExample Shopのもの (shop.example.com など) ではありません。",
    );
    act(() => root.unmount());
  });

  it("表示名の中のドメインと食い違うときは、そのドメインを出す", async () => {
    const check = {
      verified: false,
      warnings: ["name_mismatch" as const],
      claimed: "example.com",
      version: 2,
    };
    const { container, root } = await render(
      <SenderWarningBanner
        check={check}
        from={{ name: "example.com", address: "a@other.example" }}
      />,
    );
    expect(container.textContent).toContain(
      "名前に「example.com」とありますが、実際のアドレスは別のドメイン (other.example) です。",
    );
    act(() => root.unmount());
  });

  describe("自分のアカウントの写真", () => {
    const failed = {
      verified: false,
      warnings: ["dmarc_fail" as const],
      claimed: null,
      version: 2,
    };
    const shown = async (
      address: string,
      props: Partial<Parameters<typeof SenderAvatar>[0]>,
    ) => {
      photoRequests.length = 0;
      iconRequests.length = 0;
      const { container, root } = await render(
        <SenderAvatar address={{ address }} check={null} badge {...props} />,
      );
      const result = {
        // 写真の blob ("photo") から作った URL を出しているか。
        photo:
          container.querySelector("img")?.getAttribute("src") ===
          "blob:photo-5",
        icon: iconRequests.includes(address),
        badge:
          container
            .querySelector("[data-slot=sender-avatar-badge]")
            ?.getAttribute("data-badge") ?? null,
      };
      act(() => root.unmount());
      return result;
    };

    URL.createObjectURL = (blob: Blob) => `blob:photo-${blob.size}`;
    URL.revokeObjectURL = () => {};

    it("自分が送ったメールと宛先には写真を出し、ほかの画像は探さない", async () => {
      setKnownAccounts([
        { id: "acc-1", email: "Me@Example.com", photoHash: "h1" },
      ]);
      iconSource = "favicon";
      expect(await shown("me@example.com", { own: true })).toMatchObject({
        photo: true,
        icon: false,
      });
      expect(await shown("me@example.com", { contact: true })).toMatchObject({
        photo: true,
        icon: false,
      });
      // 自分でないアドレスには出さない。
      expect(await shown("other@example.com", { own: true })).toMatchObject({
        photo: false,
        icon: true,
      });
    });

    it("届いたメールでは、送信元を確かめられたときだけ出す (なりすましには出さない)", async () => {
      setKnownAccounts([
        { id: "acc-2", email: "me2@example.com", photoHash: "h2" },
      ]);
      iconSource = "favicon";
      expect(await shown("me2@example.com", { check: failed })).toMatchObject({
        photo: false,
        badge: "warning",
      });
      expect(
        await shown("me2@example.com", { check: undefined }),
      ).toMatchObject({ photo: false });
      expect(await shown("me2@example.com", { check: passed })).toMatchObject({
        photo: true,
      });
    });

    it("写真を出していても、BIMI で確かめられたら緑の盾を出す", async () => {
      setKnownAccounts([
        { id: "acc-3", email: "me3@brand.example.com", photoHash: "h3" },
      ]);
      iconSource = "bimi";
      expect(
        await shown("me3@brand.example.com", { check: passed }),
      ).toMatchObject({ photo: true, badge: "bimi" });
      setKnownAccounts([]);
    });
  });
});
