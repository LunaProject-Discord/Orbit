import { describe, expect, it } from "vitest";
import { parseThemeSetting, resolveTheme, THEME_SCRIPT } from "@/lib/theme";

describe("parseThemeSetting", () => {
  it("知っている値はそのまま、ほかは system", () => {
    expect(parseThemeSetting("light")).toBe("light");
    expect(parseThemeSetting("dark")).toBe("dark");
    expect(parseThemeSetting("system")).toBe("system");
    expect(parseThemeSetting(null)).toBe("system");
    expect(parseThemeSetting("blue")).toBe("system");
  });
});

describe("resolveTheme", () => {
  it("system は端末の値に従い、light / dark は固定", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });
});

describe("THEME_SCRIPT", () => {
  function run(stored: string | null, systemDark: boolean) {
    const classes = new Set<string>(["h-full"]);
    const root = {
      classList: {
        add: (name: string) => classes.add(name),
        remove: (...names: string[]) => {
          for (const name of names) classes.delete(name);
        },
      },
      style: { colorScheme: "" },
    };
    new Function("localStorage", "window", "document", THEME_SCRIPT)(
      { getItem: () => stored },
      { matchMedia: () => ({ matches: systemDark }) },
      { documentElement: root },
    );
    return { classes: [...classes], colorScheme: root.style.colorScheme };
  }

  it("描画前の判定が resolveTheme と同じになる", () => {
    for (const stored of ["light", "dark", "system", null]) {
      for (const systemDark of [true, false]) {
        const expected = resolveTheme(parseThemeSetting(stored), systemDark);
        const result = run(stored, systemDark);
        expect(result.classes).toContain(expected);
        expect(result.colorScheme).toBe(expected);
      }
    }
  });
});
