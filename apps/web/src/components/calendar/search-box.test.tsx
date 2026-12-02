// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SearchBox } from "@/components/mail/search-bar";
import { calendarSearchGrammar } from "@/lib/calendar/search-grammar";
import { readSearchHistory } from "@/lib/search-input";

vi.mock("@/lib/search-contacts", () => ({
  useSearchContacts: (_query: string, limit: number) =>
    limit === 0 ? [] : [{ name: "佐藤 美咲", address: "sato@example.com" }],
}));

/** Calendar の書き方を渡した検索欄 (calendar-app.tsx と同じ使い方)。 */
describe("SearchBox (Calendar の書き方)", () => {
  let container: HTMLDivElement;
  let root: Root;
  let current = "";
  const onSubmit = vi.fn();

  function Harness() {
    const [query, setQuery] = useState("");
    current = query;
    return (
      <SearchBox
        variant="popup"
        grammar={calendarSearchGrammar}
        inputId="calendar-search-input"
        nameSuggestions={(text) =>
          [
            { label: "仕事", detail: "Orbit" },
            { label: "祝日", detail: "" },
          ].filter((item) => item.label.includes(text))
        }
        placeholder="検索"
        value={{ text: query }}
        onChange={({ text }) => setQuery(text)}
        onSubmit={(text) => {
          setQuery(text);
          onSubmit(text);
        }}
      />
    );
  }

  const input = () =>
    document.getElementById("calendar-search-input") as HTMLInputElement;
  const options = () =>
    [...document.querySelectorAll('[role="option"]')].map(
      (option) => option.textContent ?? "",
    );
  const groups = () =>
    [...document.querySelectorAll('[role="listbox"] [role="group"]')].map(
      (group) => group.getAttribute("aria-label"),
    );
  const type = async (text: string) => {
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input(), text);
      input().dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const key = async (name: string) => {
    await act(async () => {
      input().dispatchEvent(
        new KeyboardEvent("keydown", { key: name, bubbles: true }),
      );
    });
  };

  beforeEach(async () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = true;
    window.localStorage.clear();
    onSubmit.mockClear();
    container = document.createElement("div");
    document.body.append(container);
    root = createRoot(container);
    await act(async () => root.render(<Harness />));
    await act(async () => input().focus());
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
  });

  it("読み上げ名は「予定を検索」で、候補には予定の演算子だけを出す", () => {
    expect(input().getAttribute("aria-label")).toBe("予定を検索");
    expect(groups()).toEqual(["検索オプション"]);
    const texts = options();
    expect(texts.map((text) => text.split(":")[0])).toEqual([
      "title",
      "location",
      "notes",
      "with",
      "calendar",
      "is",
      "has",
      "after",
      "before",
      "during",
    ]);
    expect(texts[3]).toContain("参加者 (主催者を含む)");
  });

  it("演算子の無い語では、相手を「with: 相手」の形で出し、開いているメールの候補は出さない", async () => {
    await type("sa");
    expect(groups()).toEqual(["参加者"]);
    expect(options()).toEqual(["with: 佐藤 美咲 sato@example.com"]);
  });

  it("with: の別名でも相手を出し、選ぶとチップになる", async () => {
    await type("who:sa");
    expect(container.textContent).toContain("参加者");
    expect(groups()).toEqual(["参加者"]);
    await key("Enter");
    expect(current).toBe("who:sato@example.com ");
    expect(
      container.querySelector('[aria-label="検索の条件"]')?.textContent,
    ).toContain("sato@example.com");
  });

  it("calendar: と in: ではカレンダーの名前を出す", async () => {
    await type("in:祝");
    expect(groups()).toEqual(["カレンダー"]);
    expect(options()).toEqual(["祝日"]);
    await key("ArrowDown");
    await key("Enter");
    expect(current).toBe("in:祝日 ");
  });

  it("is: の値の候補を出す", async () => {
    await type("is:");
    expect(options()).toEqual(["is:allday終日", "is:recurring繰り返し"]);
  });

  it("during: と after: では、日付のカレンダーに予定の言葉の見出しを出す", async () => {
    await type("during:");
    expect(document.body.textContent).toContain("この日にかかる予定を探す");
  });

  it("after: はその日を含まない言葉で案内する", async () => {
    await type("after:");
    expect(document.body.textContent).toContain(
      "この日より後にかかる予定を探す",
    );
  });

  it("最近の検索は、条件をラベル付きのチップにして出す (語は後ろ)", async () => {
    window.localStorage.setItem(
      "calendar.search-history.v1",
      JSON.stringify(["会議 title:定例 -with:sato", "ランチ"]),
    );
    await act(async () => input().blur());
    await act(async () => input().focus());
    const rows = [
      ...document.querySelectorAll(
        '[role="group"][aria-label="最近の検索"] [role="option"]',
      ),
    ];
    expect(rows.map((row) => row.getAttribute("aria-label"))).toEqual([
      "会議 title:定例 -with:sato",
      null,
    ]);
    expect(rows[0]?.textContent).toBe("タイトル定例除外参加者sato会議");
    expect(rows[1]?.textContent).toBe("ランチ");
    expect(
      rows[0]
        ?.querySelector('button[aria-label$="を最近の検索から削除"]')
        ?.getAttribute("aria-label"),
    ).toBe("「会議 title:定例 -with:sato」を最近の検索から削除");
  });

  it("Enter で確定し、最近の検索は Calendar の保存先に残す", async () => {
    await type("title:定例");
    await key("Enter");
    expect(onSubmit).toHaveBeenCalledWith("title:定例 ");
    expect(readSearchHistory(calendarSearchGrammar)).toEqual(["title:定例"]);
    expect(readSearchHistory()).toEqual([]);
  });
});
