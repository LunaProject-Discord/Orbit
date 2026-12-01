// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FAVICON_PNG_ID, FAVICON_SVG_ID } from "@/lib/favicon";
import {
  PAGE_TITLE_PRIORITY,
  type PageBrand,
  resetPageTitleForTest,
  setPageUnread,
  usePageBrand,
  usePageTitle,
} from "@/lib/page-title";

function Brand({ brand }: { brand: PageBrand | null }) {
  usePageBrand(brand);
  return null;
}

function Title({
  title,
  priority,
}: {
  title: string | null;
  priority?: number;
}) {
  usePageTitle(title, priority);
  return null;
}

describe("usePageBrand / usePageTitle", () => {
  let container: HTMLDivElement;
  let root: Root;
  const icon = (id: string) =>
    document.getElementById(id)?.getAttribute("href");

  beforeEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    resetPageTitleForTest();
    document.title = "Orbit";
    document.head.innerHTML = `<link rel="icon" id="${FAVICON_SVG_ID}" href="/icons/favicon-mail.svg"><link rel="icon" id="${FAVICON_PNG_ID}" href="/icons/favicon-mail.png">`;
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    setPageUnread(0);
  });

  it("アプリと画面の名前から題名とファビコンを決める", async () => {
    await act(async () =>
      root.render(
        <>
          <Brand brand="calendar" />
          <Title title="2026年12月" />
        </>,
      ),
    );
    expect(document.title).toBe("2026年12月 - Orbit Calendar");
    expect(icon(FAVICON_SVG_ID)).toBe("/icons/favicon-calendar.svg");
    expect(icon(FAVICON_PNG_ID)).toBe("/icons/favicon-calendar.png");
  });

  it("子が先に登録しても、優先度の高い名前を出す。外せば下の優先度に戻る", async () => {
    const tree = (settings: boolean) => (
      <>
        <Brand brand="mail" />
        {/* 設定 (優先度 1) を先に、アプリの画面 (優先度 0) を後に登録させる。 */}
        {settings && (
          <Title title="設定" priority={PAGE_TITLE_PRIORITY.dialog} />
        )}
        <Title title="受信トレイ" />
      </>
    );
    await act(async () => root.render(tree(true)));
    expect(document.title).toBe("設定 - Orbit Mail");
    await act(async () => root.render(tree(false)));
    expect(document.title).toBe("受信トレイ - Orbit Mail");
  });

  it("未読数はメールの画面のときだけ題名の先頭に付ける", async () => {
    await act(async () =>
      root.render(
        <>
          <Brand brand="mail" />
          <Title title="受信トレイ" />
        </>,
      ),
    );
    act(() => setPageUnread(3));
    expect(document.title).toBe("(3) 受信トレイ - Orbit Mail");
    await act(async () =>
      root.render(
        <>
          <Brand brand="calendar" />
          <Title title="2026年12月" />
        </>,
      ),
    );
    expect(document.title).toBe("2026年12月 - Orbit Calendar");
  });

  it("アプリが登録されていなければ Orbit だけにする", async () => {
    await act(async () => root.render(<Brand brand="orbit" />));
    expect(document.title).toBe("Orbit");
    expect(icon(FAVICON_SVG_ID)).toBe("/icons/favicon-orbit.svg");
    await act(async () => root.render(<Brand brand={null} />));
    expect(document.title).toBe("Orbit");
  });
});
