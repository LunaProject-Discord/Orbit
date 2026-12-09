import {
  REMOTE_IMAGE_MODES,
  type RemoteImageMode,
} from "@orbit/core/remote-images";
import { useSyncExternalStore } from "react";

/**
 * 表示や動作の設定。端末 (ブラウザー) ごとに localStorage へ保存する。
 * 画面の大きさや好みは端末によって違うので、サーバーには保存しない。
 */
/** 作成画面を開く場所 (Preferences の composePlace*)。 */
export const COMPOSE_PLACES = ["pane", "popup", "window"] as const;
export type ComposePlace = (typeof COMPOSE_PLACES)[number];
/** 作成画面で開くもの。new は新規作成、reply は返信・転送、draft は下書き (送信待ちから戻したものも) の続き。 */
export type ComposeKind = "new" | "reply" | "draft";

export type Preferences = {
  /**
   * 画面の既定のフォント。default は Gen Interface JP、system は端末の画面のフォント、
   * sans / serif / mono はゴシック体・明朝体・等幅、custom は customFont の名前を使う。
   */
  font: "default" | "system" | "sans" | "serif" | "mono" | "custom";
  /** font が custom のときに使う、端末に入っているフォントの名前。 */
  customFont: string;
  /**
   * ゴシック体・明朝体・等幅として使う、端末に入っているフォントの名前。
   * 空なら、ブラウザーが選ぶフォント (CSS の sans-serif / serif / monospace) に任せる。
   * 画面の既定のフォントとメール本文のフォントの両方に効く。
   */
  sansFont: string;
  serifFont: string;
  monoFont: string;
  /** 画面全体の文字の大きさ (標準に対する %)。 */
  fontSize: number;
  /**
   * メール一覧の見た目。cards は差出人・件名・本文を重ねたカード、table は列に分けた表。
   * table は一覧に十分な幅がある画面 (幅 768px 以上) でだけ使い、狭い画面ではカードにする。
   */
  listLayout: "cards" | "table";
  /**
   * 広い画面 (幅 1024px 以上) で、開いたメールを一覧の右と下のどちらに表示するか。
   * 狭い画面では、どちらでも一覧と入れ替わる。
   */
  readingPane: "right" | "bottom";
  /** メール一覧の行の間隔。 */
  density: "compact" | "standard" | "comfortable";
  /** メール一覧に出す本文の行数。0 なら出さない。 */
  previewLines: 0 | 1 | 2 | 3;
  /** メール一覧に、アカウントの色の点を出す。 */
  showAccountMark: boolean;
  /** 一覧などで、どのアカウントかを示す印。icon は設定したアイコン (無ければ色の点)、dot は常に色の点。 */
  accountMarkStyle: "icon" | "dot";
  /** メール一覧に、添付・スター・返信済みのマークを出す。 */
  showListIcons: boolean;
  /**
   * 差出人のアイコン (BIMI のロゴ、ドメインのファビコンなど、無ければ人のアイコン) を
   * メール一覧 (カード表示) に出す。
   */
  senderIconInList: boolean;
  /** 差出人のアイコンを、開いたメールの見出しと会話の各メールに出す。 */
  senderIconInMessage: boolean;
  /** 相手のアイコンを、プロフィールカードと宛先の候補に出す。 */
  senderIconInProfile: boolean;
  /** メールを開いたときに既読にするタイミング。 */
  markRead: "immediately" | "delay" | "never";
  /** markRead が delay のときに待つ秒数。 */
  markReadDelay: number;
  /**
   * フォントの指定が無いメール本文に使うフォント (ブラウザーの「標準フォント」に当たる)。
   * custom は bodyCustomFont の名前を使う。
   */
  bodyFont: "sans" | "serif" | "mono" | "custom";
  /** bodyFont が custom のときに使う、端末に入っているフォントの名前。 */
  bodyCustomFont: string;
  /** メール本文の文字の大きさ (px)。メール側で指定があれば、そちらが使われる。 */
  bodyFontSize: number;
  /** メール本文の行間。 */
  bodyLineHeight: number;
  /**
   * 外部の画像。auto は迷惑メールでは表示せず、追跡用と判定した画像を外して表示する。
   * all はすべて表示し、confirm はメールごとに確認する (許可した差出人のメールは表示する)。
   */
  remoteImages: RemoteImageMode;
  /**
   * メールの見出し (件名、差出人、宛先、日時)。collapsed は 2 行にまとめ、
   * expanded は差出人や宛先のアドレスまで出す。見出しのボタンで切り替えた状態を覚える。
   */
  messageHeader: "collapsed" | "expanded";
  /** 横に長い HTML の本文を、枠の幅に収まるよう縮めて表示する。メールごとにも切り替えられる (lib/body-fit.ts)。 */
  bodyAutoFit: boolean;
  /** メールの下に簡易返信欄を出す。 */
  quickReply: boolean;
  /** 一覧でメールを開くとき、いつも新しいウィンドウで開く (デスクトップ版だけ。ほかでは無視する)。 */
  messageInNewWindow: boolean;
  /**
   * デスクトップ版で作成画面を開く場所。新規作成 (composePlaceNew)、返信・転送 (composePlaceReply)、
   * 下書きの続き (composePlaceDraft) で別々に選ぶ (2026-12-09 あおいさんの指定)。pane はメールを表示する
   * 部分の中 (Outlook と同じ。幅の広い画面 1024px 以上で使い、狭い画面では popup と同じ)、
   * popup は右下に浮かぶ窓、window は新しいウィンドウ。Web 版とスマホアプリでは使わず、いつも popup。
   */
  composePlaceNew: ComposePlace;
  composePlaceReply: ComposePlace;
  composePlaceDraft: ComposePlace;
  /**
   * 返信・転送で、元のメールを見た目のまま (画像・色・背景色・表のレイアウトを保って) 引用する。
   * オフなら文字と簡単な書式だけを引用する。
   */
  quoteOriginal: boolean;
  /** 画面の切り替えなどの動き。system は端末の設定に従う。 */
  motion: "system" | "off";
  /** 1 文字のショートカットキーを使う。 */
  shortcuts: boolean;
  /**
   * トラックパッドの横スクロール (2 本指の横の動き) でも、一覧の行をスワイプする。
   * 何をするかはサーバーに保存する設定 (lib/swipe.ts) で、ここは端末ごとのオン / オフ。
   */
  trackpadSwipe: boolean;
  /**
   * 開いているメールを左右にスワイプしたときの動き。navigate は一覧の前後のメールへ移り、
   * actions は一覧の行と同じ操作 (lib/swipe.ts の設定) を行う。off は何もしない。
   */
  messageSwipe: "navigate" | "actions" | "off";
  /**
   * カレンダーを開いたときの表示。広い画面 (幅 768px 以上) と狭い画面 (スマホ) で別々に選ぶ
   * (選べる表示が違うため)。last は前回の表示 (calendar.last-view.* に覚える)。
   */
  calendarStartWide: "last" | "day" | "week" | "month" | "year" | "agenda";
  calendarStartNarrow: "last" | "day" | "3day" | "month" | "year" | "agenda";
};

export const DEFAULT_PREFERENCES: Preferences = {
  font: "default",
  customFont: "",
  sansFont: "",
  serifFont: "",
  monoFont: "",
  fontSize: 100,
  listLayout: "cards",
  readingPane: "right",
  density: "standard",
  previewLines: 2,
  showAccountMark: true,
  accountMarkStyle: "icon",
  showListIcons: true,
  senderIconInList: true,
  senderIconInMessage: true,
  senderIconInProfile: true,
  markRead: "immediately",
  markReadDelay: 3,
  bodyFont: "sans",
  bodyCustomFont: "",
  bodyFontSize: 14,
  bodyLineHeight: 1.6,
  remoteImages: "auto",
  messageHeader: "collapsed",
  bodyAutoFit: true,
  quickReply: true,
  messageInNewWindow: false,
  composePlaceNew: "window",
  composePlaceReply: "pane",
  composePlaceDraft: "pane",
  quoteOriginal: true,
  motion: "system",
  shortcuts: true,
  trackpadSwipe: true,
  messageSwipe: "navigate",
  calendarStartWide: "week",
  calendarStartNarrow: "3day",
};

export const FONT_SIZES = [87.5, 93.75, 100, 106.25, 112.5, 125] as const;
export const BODY_FONT_SIZES = [12, 13, 14, 15, 16, 18, 20] as const;
export const BODY_LINE_HEIGHTS = [1.4, 1.6, 1.8, 2] as const;
export const MARK_READ_DELAYS = [1, 3, 5, 10] as const;

const KEY = "mail.preferences.v1";

const choices: {
  [K in keyof Preferences]?: readonly Preferences[K][];
} = {
  font: ["default", "system", "sans", "serif", "mono", "custom"],
  fontSize: FONT_SIZES,
  listLayout: ["cards", "table"],
  readingPane: ["right", "bottom"],
  density: ["compact", "standard", "comfortable"],
  previewLines: [0, 1, 2, 3],
  accountMarkStyle: ["icon", "dot"],
  markRead: ["immediately", "delay", "never"],
  markReadDelay: MARK_READ_DELAYS,
  bodyFont: ["sans", "serif", "mono", "custom"],
  bodyFontSize: BODY_FONT_SIZES,
  bodyLineHeight: BODY_LINE_HEIGHTS,
  remoteImages: REMOTE_IMAGE_MODES,
  messageHeader: ["collapsed", "expanded"],
  composePlaceNew: COMPOSE_PLACES,
  composePlaceReply: COMPOSE_PLACES,
  composePlaceDraft: COMPOSE_PLACES,
  motion: ["system", "off"],
  messageSwipe: ["navigate", "actions", "off"],
  calendarStartWide: ["last", "day", "week", "month", "year", "agenda"],
  calendarStartNarrow: ["last", "day", "3day", "month", "year", "agenda"],
};

/** 保存してあった値を読む。形の合わない項目や知らない値は、標準の値にする。 */
export function parsePreferences(raw: string | null): Preferences {
  let saved: unknown;
  try {
    saved = JSON.parse(raw ?? "null");
  } catch {
    saved = null;
  }
  if (typeof saved !== "object" || saved === null) return DEFAULT_PREFERENCES;
  const result: Record<string, unknown> = { ...DEFAULT_PREFERENCES };
  for (const key of Object.keys(DEFAULT_PREFERENCES) as (keyof Preferences)[]) {
    const value = renamedValue(key, (saved as Record<string, unknown>)[key]);
    if (typeof value !== typeof DEFAULT_PREFERENCES[key]) continue;
    const allowed = choices[key] as readonly unknown[] | undefined;
    if (allowed && !allowed.includes(value)) continue;
    result[key] = FONT_NAME_KEYS.has(key)
      ? cleanFontName(String(value))
      : value;
  }
  return result as Preferences;
}

/**
 * 以前の値を、いまの値に読み替える。外部の画像の always (常に表示) は all にする
 * (ask は以前の標準だったので、知らない値として標準の auto に戻る)。
 */
function renamedValue(key: keyof Preferences, value: unknown): unknown {
  if (key === "remoteImages" && value === "always") return "all";
  return value;
}

/** フォントの名前を入れる項目。読むときに cleanFontName を通す。 */
const FONT_NAME_KEYS: ReadonlySet<keyof Preferences> = new Set([
  "customFont",
  "bodyCustomFont",
  "sansFont",
  "serifFont",
  "monoFont",
]);

/**
 * フォント名から、CSS の値を壊す文字を取り除く。
 * 引用符の中に入れて使うので、引用符・バックスラッシュ・タグの記号などは通さない。
 * 「M+ 1p」「Source Han Sans (JP)」のような名前は使えるよう、+ と () は残す。
 */
export function cleanFontName(name: string): string {
  return name
    .replace(/[^\p{L}\p{N} _.+()-]/gu, "")
    .trim()
    .slice(0, 100);
}

const SANS = '"Gen Interface JP", ui-sans-serif, system-ui, sans-serif';
const HEADING = `"Gen Interface JP Display", ${SANS}`;
const SYSTEM = "system-ui, sans-serif";
// 種類ごとのフォントを指定していないときは、OS ごとの代表的な日本語フォントを並べ、
// どれも無ければブラウザーが選ぶフォント (総称ファミリー) に任せる。
const GOTHIC =
  '"Hiragino Sans", "Hiragino Kaku Gothic ProN", "Yu Gothic", "YuGothic", "Noto Sans JP", "Noto Sans CJK JP", Meiryo, sans-serif';
const SERIF =
  '"Noto Serif JP", "Yu Mincho", "YuMincho", "Hiragino Mincho ProN", serif';
const MONO =
  'ui-monospace, "SFMono-Regular", Consolas, "Noto Sans Mono CJK JP", monospace';

type GenericFont = "sans" | "serif" | "mono";
type GenericFontNames = Pick<
  Preferences,
  "sansFont" | "serifFont" | "monoFont"
>;

/** 名前を指定したフォントを先頭に置く。名前が空なら、続きだけを返す。 */
function withFont(name: string, fallback: string): string {
  const cleaned = cleanFontName(name);
  return cleaned ? `"${cleaned}", ${fallback}` : fallback;
}

/**
 * ゴシック体・明朝体・等幅の font-family。種類ごとのフォントを設定していれば先頭に置く
 * (その端末に無いフォントでも、続きのフォントで表示できる)。
 */
export function genericFontFamily(
  kind: GenericFont,
  preferences: Partial<GenericFontNames> = {},
): string {
  switch (kind) {
    case "serif":
      return withFont(preferences.serifFont ?? "", SERIF);
    case "mono":
      return withFont(preferences.monoFont ?? "", MONO);
    default:
      return withFont(preferences.sansFont ?? "", GOTHIC);
  }
}

/** 画面のフォント (本文用・見出し用・等幅) の font-family。 */
export function appFontFamily(
  preferences: Pick<Preferences, "font" | "customFont"> &
    Partial<GenericFontNames>,
): { sans: string; heading: string; mono: string } {
  const mono = genericFontFamily("mono", preferences);
  const same = (family: string) => ({ sans: family, heading: family, mono });
  switch (preferences.font) {
    case "system":
      return same(SYSTEM);
    case "sans":
    case "serif":
    case "mono":
      return same(genericFontFamily(preferences.font, preferences));
    case "custom": {
      const name = cleanFontName(preferences.customFont);
      if (!name) return { sans: SANS, heading: HEADING, mono };
      return same(`"${name}", ${SANS}`);
    }
    default:
      return { sans: SANS, heading: HEADING, mono };
  }
}

type BodyFontPreferences = Pick<Preferences, "bodyFont"> &
  Partial<GenericFontNames & Pick<Preferences, "bodyCustomFont">>;

/** フォントの指定が無いメール本文に使う font-family。 */
export function bodyFontFamily(preferences: BodyFontPreferences): string {
  // 本文のゴシック体は、指定が無ければ今までどおり端末の画面のフォントにする。
  const sans = withFont(preferences.sansFont ?? "", SYSTEM);
  switch (preferences.bodyFont) {
    case "serif":
    case "mono":
      return genericFontFamily(preferences.bodyFont, preferences);
    case "custom":
      return withFont(preferences.bodyCustomFont ?? "", sans);
    default:
      return sans;
  }
}

/** メール本文 (iframe の中) に付けるスタイル。 */
export function bodyStyle(
  preferences: BodyFontPreferences &
    Pick<Preferences, "bodyFontSize" | "bodyLineHeight">,
): string {
  return `font-family:${bodyFontFamily(preferences)};font-size:${preferences.bodyFontSize}px;line-height:${preferences.bodyLineHeight}`;
}

/**
 * メール本文 (iframe の中) に足すスタイルの規則。
 * 等幅のフォントを設定していれば、フォントの指定が無い等幅の部分 (pre、code など) に使う。
 * メール側のスタイルより前に置くので、メール側の指定があれば、そちらが使われる。
 */
export function bodyExtraCss(preferences: Partial<GenericFontNames>): string {
  if (!cleanFontName(preferences.monoFont ?? "")) return "";
  return `pre,code,kbd,samp,tt,listing,plaintext,xmp{font-family:${genericFontFamily("mono", preferences)}}`;
}

let current: Preferences | null = null;
const listeners = new Set<() => void>();

function read(): Preferences {
  if (current) return current;
  try {
    current = parsePreferences(window.localStorage.getItem(KEY));
  } catch {
    current = DEFAULT_PREFERENCES;
  }
  return current;
}

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // ほかのタブで変えた設定も反映する。
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== KEY) return;
    current = null;
    emit();
  };
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

/** いまの設定。変わると、使っている部品を描き直す。 */
export function usePreferences(): Preferences {
  return useSyncExternalStore(subscribe, read, () => DEFAULT_PREFERENCES);
}

/** 設定の一部を変えて保存する。 */
export function updatePreferences(patch: Partial<Preferences>) {
  current = parsePreferences(JSON.stringify({ ...read(), ...patch }));
  try {
    window.localStorage.setItem(KEY, JSON.stringify(current));
  } catch {
    // 保存できなくても、このページを開いている間は有効。
  }
  emit();
}

/** すべての設定を標準に戻す。 */
export function resetPreferences() {
  current = DEFAULT_PREFERENCES;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    // 消せなくても、このページを開いている間は標準の値になる。
  }
  emit();
}

/**
 * メールを表示する場所。window はデスクトップ版だけの「新しいウィンドウ」
 * (messageInNewWindow。一覧と並べる位置は readingPane のまま覚えておく)。
 */
export type MessagePlace = Preferences["readingPane"] | "window";

/** いまの「メールを表示する場所」。window を選べない環境 (desktop が false) では right / bottom だけ。 */
export function messagePlace(
  preferences: Pick<Preferences, "readingPane" | "messageInNewWindow">,
  desktop: boolean,
): MessagePlace {
  return desktop && preferences.messageInNewWindow
    ? "window"
    : preferences.readingPane;
}

/** 「メールを表示する場所」を選んだときに保存する値。 */
export function messagePlacePatch(place: MessagePlace): Partial<Preferences> {
  return place === "window"
    ? { messageInNewWindow: true }
    : { readingPane: place, messageInNewWindow: false };
}

/** 作成画面で開くものごとの設定の項目。 */
export const COMPOSE_PLACE_KEYS = {
  new: "composePlaceNew",
  reply: "composePlaceReply",
  draft: "composePlaceDraft",
} as const satisfies Record<ComposeKind, keyof Preferences>;

/** 作成画面を実際に開く場所。設定はデスクトップ版だけで、ほか (desktop が false) ではいつも popup (浮かぶ窓、スマホ幅は全画面)。 */
export function composePlaceFor(
  preferences: Pick<Preferences, (typeof COMPOSE_PLACE_KEYS)[ComposeKind]>,
  kind: ComposeKind,
  desktop: boolean,
): ComposePlace {
  return desktop ? preferences[COMPOSE_PLACE_KEYS[kind]] : "popup";
}
