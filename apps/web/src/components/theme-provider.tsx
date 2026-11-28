"use client";

import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  useSyncExternalStore,
} from "react";
import { listenNativeSystemDark } from "@/lib/native/app";
import {
  parseThemeSetting,
  type ResolvedTheme,
  resolveTheme,
  THEME_KEY,
  type ThemeSetting,
} from "@/lib/theme";

type ThemeContextValue = {
  /** 選んでいるテーマ。表示する前 (サーバーで作る HTML) は undefined。 */
  theme: ThemeSetting | undefined;
  /** 実際に使っている色。表示する前は undefined。 */
  resolvedTheme: ResolvedTheme | undefined;
  setTheme: (theme: string) => void;
};

const ThemeContext = createContext<ThemeContextValue>({
  theme: undefined,
  resolvedTheme: undefined,
  setTheme: () => {},
});

/** テーマを読む・変える。 */
export function useTheme(): ThemeContextValue {
  return useContext(ThemeContext);
}

// ---- 保存してある値 (localStorage)。ほかのウィンドウで変えたときも storage で届く。

const listeners = new Set<() => void>();

function subscribeStorage(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === THEME_KEY) listener();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function readStored(): string | null {
  try {
    return window.localStorage.getItem(THEME_KEY);
  } catch {
    return null;
  }
}

function writeStored(value: ThemeSetting) {
  try {
    window.localStorage.setItem(THEME_KEY, value);
  } catch {
    // 保存できなくても、この画面の中では切り替わる。
  }
  for (const listener of listeners) listener();
}

// ---- 端末 (OS) のライト / ダーク。

const DARK_QUERY = "(prefers-color-scheme: dark)";

function subscribeMedia(listener: () => void) {
  const list = window.matchMedia(DARK_QUERY);
  list.addEventListener("change", listener);
  return () => list.removeEventListener("change", listener);
}

/**
 * 端末がダークか。ブラウザーとデスクトップ版は prefers-color-scheme の変化を受け取る。
 * スマホアプリ (Android) の WebView は、起動中に OS 側を切り替えても prefers-color-scheme が
 * 変わらないことがあるので、端末側 (AppShell) から届く値を優先する。
 */
function useSystemDark(): boolean {
  const media = useSyncExternalStore(
    subscribeMedia,
    () => window.matchMedia(DARK_QUERY).matches,
    () => false,
  );
  const [native, setNative] = useState<boolean | null>(null);
  useEffect(() => listenNativeSystemDark(setNative), []);
  return native ?? media;
}

/** html の class を変える。変える間だけ要素の切り替えの動きを止め、色がずれて変わって見えないようにする。 */
function applyToDocument(resolved: ResolvedTheme) {
  const root = document.documentElement;
  if (root.classList.contains(resolved) && root.style.colorScheme === resolved)
    return;
  const style = document.createElement("style");
  style.appendChild(
    document.createTextNode("*,*::before,*::after{transition:none!important}"),
  );
  document.head.appendChild(style);
  root.classList.remove("light", "dark");
  root.classList.add(resolved);
  root.style.colorScheme = resolved;
  // 描画を確定させてから外す。
  void window.getComputedStyle(document.body).opacity;
  setTimeout(() => style.remove(), 1);
}

/**
 * テーマ (ライト / ダーク / システム) を管理する。
 * 最初の色は layout の head の THEME_SCRIPT が描画前に決め、その後の変化をここで反映する。
 */
export function ThemeProvider({ children }: { children: ReactNode }) {
  const stored = useSyncExternalStore(subscribeStorage, readStored, () => null);
  // サーバーで作る HTML と食い違わないよう、表示してから値を出す。
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);

  const theme = parseThemeSetting(stored);
  const systemDark = useSystemDark();
  const resolved = resolveTheme(theme, systemDark);

  useEffect(() => {
    if (mounted) applyToDocument(resolved);
  }, [mounted, resolved]);

  const setTheme = useCallback((next: string) => {
    writeStored(parseThemeSetting(next));
  }, []);

  const value = useMemo<ThemeContextValue>(
    () => ({
      theme: mounted ? theme : undefined,
      resolvedTheme: mounted ? resolved : undefined,
      setTheme,
    }),
    [mounted, theme, resolved, setTheme],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
