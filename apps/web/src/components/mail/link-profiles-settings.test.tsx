// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  choiceOptions,
  LinkProfilesSettings,
} from "@/components/mail/link-profiles-settings";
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

describe("choiceOptions", () => {
  const browsers: LinkBrowser[] = [
    {
      id: "edge",
      name: "Microsoft Edge",
      profiles: [
        { id: "Default", name: "個人", email: "aoi@outlook.jp" },
        { id: "Profile 1", name: "仕事", email: "aoi@contoso.com" },
      ],
    },
    { id: "brave", name: "Brave", profiles: [] },
    {
      id: "firefox",
      name: "Firefox",
      profiles: [{ id: "default", name: "default", email: null }],
    },
  ];

  it("プロファイルはブラウザーごとにまとめ、一覧ではブラウザー名を省く", () => {
    const options = choiceOptions(browsers, null, { mode: "auto" });
    expect(options.general.map((item) => item.value)).toEqual([
      "auto",
      "default",
    ]);
    expect(
      options.browsers.map((group) => [
        group.name,
        group.options.map((item) => item.itemLabel),
      ]),
    ).toEqual([
      ["Microsoft Edge", ["個人 (aoi@outlook.jp)", "仕事 (aoi@contoso.com)"]],
      ["Firefox", ["default"]],
    ]);
    expect(options.browsers[0]?.options[1]?.label).toBe(
      "Microsoft Edge · 仕事 (aoi@contoso.com)",
    );
    expect(options.missing).toBeNull();
  });

  it("アカウントの行には、アプリ全体の設定に従う選択肢を先頭に出す", () => {
    const options = choiceOptions(browsers, "aoi@contoso.com", null, {
      mode: "profile",
      browser: "firefox",
      profile: "default",
    });
    expect(options.general[0]).toEqual({
      value: "inherit",
      label: "アプリ全体の設定に従う (Firefox · default)",
      itemLabel: "アプリ全体の設定に従う (Firefox · default)",
    });
    expect(options.general[1]?.label).toBe(
      "自動: Microsoft Edge · 仕事 (aoi@contoso.com)",
    );
  });

  it("無くなったプロファイルを選んでいても、選んだままに見せる", () => {
    const options = choiceOptions(browsers, "a@example.com", {
      mode: "profile",
      browser: "edge",
      profile: "Profile 9",
    });
    expect(options.missing?.value).toBe(JSON.stringify(["edge", "Profile 9"]));
  });
});
