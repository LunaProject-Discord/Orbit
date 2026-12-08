// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LinkProfilesSettings } from "@/components/mail/link-profiles-settings";
import type { LinkBrowser } from "@/lib/link-profiles";

const mocks = vi.hoisted(() => ({
  browsers: null as LinkBrowser[] | null,
}));

vi.mock("@/lib/desktop/app", async (original) => ({
  ...(await original<typeof import("@/lib/desktop/app")>()),
  isDesktopApp: () => true,
}));

vi.mock("@/lib/link-profiles", async (original) => ({
  ...(await original<typeof import("@/lib/link-profiles")>()),
  listLinkBrowsers: async () => mocks.browsers,
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function render() {
  await act(async () => {
    root.render(<LinkProfilesSettings accounts={[]} />);
  });
}

describe("LinkProfilesSettings", () => {
  it("アプリ本体が一覧に対応していなければ、本体の更新が必要と出す", async () => {
    mocks.browsers = null;
    await render();
    expect(container.textContent).toContain("アプリ本体の更新が必要です");
    expect(container.textContent).not.toContain("見つかりませんでした");
  });

  it("本体が対応していて一覧が空なら、ブラウザーが見つからないと出す", async () => {
    mocks.browsers = [];
    await render();
    expect(container.textContent).toContain(
      "プロファイルを選べるブラウザーが見つかりませんでした",
    );
    expect(container.textContent).not.toContain("アプリ本体の更新が必要です");
  });
});
