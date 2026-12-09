/**
 * 返信・転送で、元のメールの見た目のまま引用するときに残す style と属性。
 *
 * 引用は作成画面 (アプリの画面の中の contenteditable) に入るので、画面の外へはみ出したり
 * ほかの部品に重なったりする指定 (position、z-index、負の margin、transform など) と、
 * 外部を読み込む指定 (url()、@import、image-set() など) は残さない。
 * 値は決まった形だけを通し、かっこは色の rgb() / hsl() のほかは通さない。
 */

const NUMBER = String.raw`\d{1,4}(?:\.\d{1,4})?|\.\d{1,4}`;
/** 長さ (負の値は通さない)。 */
const LENGTH = `(?:0|(?:${NUMBER})(?:px|pt|em|rem|%|ex|ch)?)`;
const LENGTH_RE = new RegExp(`^${LENGTH}$`);
const LENGTHS_RE = new RegExp(`^${LENGTH}(?:\\s+${LENGTH}){0,3}$`);
const MARGINS_RE = new RegExp(
  `^(?:${LENGTH}|auto)(?:\\s+(?:${LENGTH}|auto)){0,3}$`,
);
const SIZE_RE = new RegExp(
  `^(?:${LENGTH}|auto|none|fit-content|max-content|min-content)$`,
);

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;
const FUNCTION_COLOR =
  /^(?:rgba?|hsla?)\(\s*[\d.]+%?\s*[, ]\s*[\d.]+%?\s*[, ]\s*[\d.]+%?\s*(?:[,/]\s*[\d.]+%?\s*)?\)$/;
/** 色の名前 (red、white など)。英字だけなので、関数や url は入らない。 */
const NAMED_COLOR = /^[a-z]{3,20}$/;

export function isColor(value: string): boolean {
  return (
    HEX.test(value) || FUNCTION_COLOR.test(value) || NAMED_COLOR.test(value)
  );
}

const BORDER_STYLE =
  /^(?:none|hidden|solid|dashed|dotted|double|groove|ridge|inset|outset)$/;
const BORDER_WIDTH = new RegExp(`^(?:${LENGTH}|thin|medium|thick)$`);

/** border の短縮形 (幅・線の種類・色を 3 つまで)。 */
function isBorder(value: string): boolean {
  // rgb( 1, 2, 3 ) の中の空白で分かれないよう、かっこの中の空白を詰めてから分ける。
  const parts = value
    .replace(
      /\(([^)]*)\)/g,
      (_, inner: string) => `(${inner.replace(/\s+/g, "")})`,
    )
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0 || parts.length > 3) return false;
  return parts.every(
    (part) =>
      BORDER_WIDTH.test(part) || BORDER_STYLE.test(part) || isColor(part),
  );
}

function keywords(list: string): RegExp {
  return new RegExp(`^(?:${list})$`);
}

type Check = RegExp | ((value: string) => boolean);

const SIDES = ["top", "right", "bottom", "left"];

const CHECKS: Record<string, Check> = {
  color: isColor,
  "background-color": isColor,
  "font-family": /^[\p{L}\p{N}\s,"'\-._]{1,300}$/u,
  "font-size": new RegExp(
    `^(?:${LENGTH}|xx-small|x-small|small|medium|large|x-large|xx-large|xxx-large|smaller|larger)$`,
  ),
  "font-weight": /^(?:normal|bold|bolder|lighter|[1-9]00)$/,
  "font-style": /^(?:normal|italic|oblique)$/,
  "font-variant": /^(?:normal|small-caps)$/,
  "line-height": new RegExp(`^(?:normal|${LENGTH})$`),
  "letter-spacing": new RegExp(`^(?:normal|${LENGTH})$`),
  "word-spacing": new RegExp(`^(?:normal|${LENGTH})$`),
  "text-align": /^(?:left|right|center|justify|start|end)$/,
  "text-indent": LENGTH_RE,
  "text-transform": /^(?:none|uppercase|lowercase|capitalize)$/,
  "text-decoration":
    /^(?:none|underline|line-through|overline)(?:\s+(?:underline|line-through|overline))*$/,
  "text-decoration-line":
    /^(?:none|underline|line-through|overline)(?:\s+(?:underline|line-through|overline))*$/,
  "vertical-align": new RegExp(
    `^(?:baseline|top|middle|bottom|text-top|text-bottom|sub|super|${LENGTH})$`,
  ),
  "white-space": /^(?:normal|nowrap|pre|pre-wrap|pre-line|break-spaces)$/,
  "word-break": /^(?:normal|break-all|keep-all|break-word)$/,
  "overflow-wrap": /^(?:normal|break-word|anywhere)$/,
  "word-wrap": /^(?:normal|break-word)$/,
  direction: /^(?:ltr|rtl)$/,
  display: keywords(
    "block|inline|inline-block|table|table-row|table-cell|table-row-group|table-header-group|table-footer-group|list-item",
  ),
  float: /^(?:left|right|none)$/,
  clear: /^(?:left|right|both|none)$/,
  "box-sizing": /^(?:border-box|content-box)$/,
  width: SIZE_RE,
  "min-width": SIZE_RE,
  "max-width": SIZE_RE,
  height: SIZE_RE,
  "min-height": SIZE_RE,
  "max-height": SIZE_RE,
  padding: LENGTHS_RE,
  margin: MARGINS_RE,
  border: isBorder,
  "border-width": (value) =>
    value.split(/\s+/).length <= 4 &&
    value.split(/\s+/).every((part) => BORDER_WIDTH.test(part)),
  "border-style": (value) =>
    value.split(/\s+/).length <= 4 &&
    value.split(/\s+/).every((part) => BORDER_STYLE.test(part)),
  "border-color": (value) => isColor(value),
  "border-radius": LENGTHS_RE,
  "border-collapse": /^(?:collapse|separate)$/,
  "border-spacing": new RegExp(`^${LENGTH}(?:\\s+${LENGTH})?$`),
  "table-layout": /^(?:auto|fixed)$/,
  "list-style-type": keywords(
    "none|disc|circle|square|decimal|decimal-leading-zero|lower-alpha|upper-alpha|lower-roman|upper-roman|lower-latin|upper-latin",
  ),
};
for (const side of SIDES) {
  CHECKS[`padding-${side}`] = LENGTH_RE;
  CHECKS[`margin-${side}`] = new RegExp(`^(?:${LENGTH}|auto)$`);
  CHECKS[`border-${side}`] = isBorder;
  CHECKS[`border-${side}-width`] = BORDER_WIDTH;
  CHECKS[`border-${side}-style`] = BORDER_STYLE;
  CHECKS[`border-${side}-color`] = isColor;
}

/** 値に入っていてはいけない文字・語 (念のため、どの項目でも落とす)。 */
const UNSAFE = /url\s*\(|expression|image-set|var\s*\(|[\\<>{};@!]|\/\*/i;

/**
 * 元のメールの style から、引用に残す項目を選ぶ。
 * background は色だけの指定なら background-color にする (画像の指定は落とす)。
 */
export function originalDeclarations(
  declarations: readonly [string, string][],
): [string, string][] {
  const kept: [string, string][] = [];
  for (const [rawName, value] of declarations) {
    if (value === "" || UNSAFE.test(value)) continue;
    const name = rawName === "background" ? "background-color" : rawName;
    const check = CHECKS[name];
    if (!check) continue;
    const ok = typeof check === "function" ? check(value) : check.test(value);
    if (ok) kept.push([name, value]);
  }
  return kept;
}

/** 表の属性の値 (幅・高さ・余白)。数字か % だけ。 */
const DIMENSION = /^\d{1,4}%?$/;
const ALIGN = /^(?:left|right|center|justify)$/;
const VALIGN = /^(?:top|middle|bottom|baseline)$/;

/** 元のメールの HTML 属性で、見た目に関わるもの (表の幅や背景色など)。 */
const ATTRIBUTES: Record<string, Record<string, Check>> = {
  table: {
    width: DIMENSION,
    height: DIMENSION,
    cellpadding: /^\d{1,3}$/,
    cellspacing: /^\d{1,3}$/,
    border: /^\d{1,2}$/,
    bgcolor: isColor,
    align: ALIGN,
  },
  td: {
    width: DIMENSION,
    height: DIMENSION,
    bgcolor: isColor,
    align: ALIGN,
    valign: VALIGN,
    nowrap: /^(?:|nowrap)$/,
  },
  tr: { bgcolor: isColor, align: ALIGN, valign: VALIGN, height: DIMENSION },
  img: { width: DIMENSION, height: DIMENSION, border: /^\d{1,2}$/ },
  div: { align: ALIGN },
  p: { align: ALIGN },
  h1: { align: ALIGN },
  h2: { align: ALIGN },
  h3: { align: ALIGN },
  h4: { align: ALIGN },
  h5: { align: ALIGN },
  h6: { align: ALIGN },
  hr: { width: DIMENSION, size: /^\d{1,2}$/, color: isColor, align: ALIGN },
};
ATTRIBUTES.th = ATTRIBUTES.td ?? {};

/** 要素の見た目の属性を、属性の文字列にする (先頭に空白が付く)。 */
export function originalAttributes(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const checks = ATTRIBUTES[tag];
  if (!checks) return "";
  let out = "";
  for (const [name, check] of Object.entries(checks)) {
    const raw = element.getAttribute(name);
    if (raw === null) continue;
    const value = raw.trim().toLowerCase();
    const ok = typeof check === "function" ? check(value) : check.test(value);
    if (!ok) continue;
    out += value === "" ? ` ${name}` : ` ${name}="${value}"`;
  }
  return out;
}

/** 引用に入れてよい画像の URL。http(s) と、data: のふつうの画像 (SVG は除く) だけ。 */
export function originalImageUrl(raw: string | null): string | null {
  const value = raw?.trim() ?? "";
  if (value.length > 1_000_000) return null;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(value)) return value;
  if (
    /^data:image\/(?:png|gif|jpeg|jpg|webp);base64,[a-z0-9+/=\s]+$/i.test(value)
  )
    return value.replace(/\s+/g, "");
  return null;
}
