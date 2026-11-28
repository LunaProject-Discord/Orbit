/**
 * 画面のテーマ (ライト / ダーク) の決め方。
 *
 * - light / dark: 常にその色。
 * - system: 端末 (OS) の設定に合わせる。起動中に OS 側が切り替わったら、すぐに追従する。
 *
 * 選んだテーマは端末ごとに localStorage へ保存する (サーバーには保存しない)。
 * キーの "theme" は以前使っていた next-themes と同じなので、前の選択をそのまま引き継ぐ。
 */

export type ThemeSetting = "light" | "dark" | "system";
export type ResolvedTheme = "light" | "dark";

export const THEME_KEY = "theme";

/** 保存してあった値を読む。知らない値なら system (OS に合わせる)。 */
export function parseThemeSetting(value: string | null): ThemeSetting {
  return value === "light" || value === "dark" || value === "system"
    ? value
    : "system";
}

/** 実際に使う色。 */
export function resolveTheme(
  setting: ThemeSetting,
  systemDark: boolean,
): ResolvedTheme {
  if (setting === "system") return systemDark ? "dark" : "light";
  return setting;
}

/**
 * 最初の描画の前に html の class を決める、head に入れるスクリプト。
 * React が動き出す前に色を決めないと、一瞬ライトで描かれてからダークに変わる。
 * 判定は resolveTheme と同じ (変えるときは両方そろえる)。
 */
export const THEME_SCRIPT = `(function(){try{var s=null;try{s=localStorage.getItem(${JSON.stringify(THEME_KEY)})}catch(e){}var d=s==="dark"||(s!=="light"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=document.documentElement;r.classList.remove("light","dark");r.classList.add(d?"dark":"light");r.style.colorScheme=d?"dark":"light"}catch(e){}})();`;
