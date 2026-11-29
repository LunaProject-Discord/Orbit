// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";

let iconSource: "bimi" | "favicon" = "favicon";
vi.mock("@/lib/api", async (original) => ({
  ...(await original<typeof import("@/lib/api")>()),
  fetchSenderIcon: vi.fn(async () => ({
    blob: new Blob(["x"]),
    source: iconSource,
  })),
}));

const { SenderWarningMark, VerifiedSenderMark } = await import(
  "./sender-check"
);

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
      await Promise.resolve();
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
});
