"use client";

import {
  imageSenderDomain,
  imageSenderMatches,
  isSharedMailDomain,
} from "@orbit/core/remote-images";
import { cn } from "cn";
import {
  ArchiveIcon,
  ArrowLeftIcon,
  ChevronDownIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  FileCodeIcon,
  FolderInputIcon,
  FoldHorizontalIcon,
  ForwardIcon,
  ImageIcon,
  ImageOffIcon,
  InfoIcon,
  Link2OffIcon,
  MailCheckIcon,
  MailIcon,
  MailOpenIcon,
  MessagesSquareIcon,
  MoreHorizontalIcon,
  OctagonAlertIcon,
  PaperclipIcon,
  ReplyAllIcon,
  ReplyIcon,
  ShieldCheckIcon,
  SignatureIcon,
  StarIcon,
  TextSearchIcon,
  Trash2Icon,
  UserRoundIcon,
} from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { OrbitMark } from "@/components/brand/orbit-logo";
import { Hint } from "@/components/hint";
import { ExactTime } from "@/components/mail/exact-time";
import { InviteCard, useMessageInvite } from "@/components/mail/invite-card";
import { MailboxMark, MoveTarget } from "@/components/mail/mailbox-icon";
import { MessageAttachments } from "@/components/mail/message-attachments";
import {
  MessageFindBar,
  MessageFindField,
} from "@/components/mail/message-find-bar";
import {
  MessageSwipe,
  type MessageSwipeSide,
  SwipeSurfaceContext,
} from "@/components/mail/message-swipe";
import { PlainTextBody } from "@/components/mail/plain-text-body";
import {
  type ProfileActions,
  ProfileName,
  ProfileNames,
} from "@/components/mail/profile-card";
import { QuickReply } from "@/components/mail/quick-reply";
import { SenderAvatar } from "@/components/mail/sender-avatar";
import {
  AuthResultsRows,
  SenderWarningBanner,
  SenderWarningMark,
  VerifiedSenderMark,
} from "@/components/mail/sender-check";
import { swipeLooks } from "@/components/mail/swipe-row";
import { showDisabledLink, showNotice } from "@/components/mail/toasts";
import {
  ToolbarButton,
  ToolbarSeparator,
  ToolbarTooltip,
} from "@/components/toolbar-button";
import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Skeleton } from "@/components/ui/skeleton";
import { TooltipProvider } from "@/components/ui/tooltip";
import { AccountListMark } from "@/lib/account-icons";
import type { MessageActionInput } from "@/lib/actions";
import {
  type Account,
  type Address,
  ApiError,
  type Attachment,
  type MailboxSummary,
  type MessageDetail,
  type MessageSummary,
  type SignatureRule,
  type SwipeSettings,
  type ThreadMessage,
} from "@/lib/api";
import {
  normalizeContentId,
  patchCidReferences,
  replaceCidReferences,
  splitAttachments,
  withoutInvitePart,
} from "@/lib/attachments";
import { hardenBodyDocument, isInsideLink } from "@/lib/body-document";
import {
  bindPinch,
  bodyZoom,
  clampPinchScale,
  keepPoint,
  pinchOffset,
  rubberPinchScale,
  scrollParentOf,
  setBodyFitOverride,
  useBodyFitOverride,
  zoomStyle,
} from "@/lib/body-fit";
import { type ComposeMode, senderAccount } from "@/lib/compose";
import { useDateStyle } from "@/lib/date-format-settings";
import { isDesktopApp } from "@/lib/desktop/app";
import { attachTextMenu, LINKS_OFF_ATTRIBUTE } from "@/lib/desktop/text-menu";
import {
  DISABLED_LINK_STYLE,
  disabledLinkOf,
  disableLinks,
} from "@/lib/disabled-links";
import {
  externalLinkOf,
  externalUrl,
  handlesExternalLinks,
  interceptExternalLinks,
} from "@/lib/external-links";
import {
  addressLabel,
  formatFullDate,
  formatHeaderDate,
  formatListDate,
} from "@/lib/format";
import { addImageSender, useImageSenders } from "@/lib/image-senders";
import { findLinks, linkifyHtml } from "@/lib/linkify";
import { useFontFaceCss } from "@/lib/local-fonts";
import { actionTargets, mailboxLabel, useMailboxes } from "@/lib/mailboxes";
import { openMessageSource, sourceShortcutLabel } from "@/lib/message-source";
import {
  fetchAttachment,
  getMessage,
  getThread,
  isFresh,
  loadSavedMessage,
  loadSavedThread,
  peekMessage,
  peekThread,
  warmConversation,
} from "@/lib/offline";
import { PAGE_TITLE_PRIORITY, usePageTitle } from "@/lib/page-title";
import {
  type ActionHandler,
  type ActionOptions,
  skipsDeleteConfirm,
} from "@/lib/permanent-delete";
import {
  bodyExtraCss,
  bodyFontFamily,
  bodyStyle,
  updatePreferences,
  usePreferences,
} from "@/lib/preferences";
import {
  buildPrintDocument,
  type PrintableMessage,
  printHtml,
} from "@/lib/print-message";
import { rememberImageLevel } from "@/lib/quote-image-level";
import {
  higherImageLevel,
  type ImageLevel,
  initialImageLevel,
  shouldAskToRemember,
} from "@/lib/remote-image-level";
import { DESKTOP_SCROLLBARS_ATTRIBUTE } from "@/lib/scrollbar-hover";
import { shortcutLabels } from "@/lib/shortcuts";
import { findContactRule, findThreadRule } from "@/lib/signatures";
import { resolveSwipe, useSwipeSettings } from "@/lib/swipe";
import { filterTrackingImages, serializeForBody } from "@/lib/tracking-images";
import { unsubscribeLinks } from "@/lib/unsubscribe";
import {
  isWebFontStylesheet,
  useWebFontStylesheets,
  WEB_FONT_FILE_ORIGINS,
  WEB_FONT_STYLE_ORIGINS,
} from "@/lib/web-fonts";

/**
 * 本文が外部サーバーの画像を参照しているか。
 * 「画像を表示」の案内を出すかどうかを決めるだけなので、厳密な解析はしない
 * (読み込みを実際に止めているのは iframe 側の CSP)。
 */
export function hasRemoteImages(html: string): boolean {
  return (
    /<img\b[^>]*\ssrc\s*=\s*["']?\s*(https?:)?\/\//i.test(html) ||
    /\bbackground\s*=\s*["']?\s*(https?:)?\/\//i.test(html) ||
    /\s(?:srcset|poster)\s*=\s*["']?\s*(https?:)?\/\//i.test(html) ||
    /url\(\s*["']?\s*(https?:)?\/\//i.test(html)
  );
}

/**
 * 本文の iframe の中のスクロールバー。アプリ側 (globals.css) と同じ見た目にする。
 * iframe の中ではスクリプトを動かさず、スクロール中かどうかが分からないので、
 * 本文にカーソルを乗せている間だけつまみを出し、つまみに乗ったら太くする。
 * 色は html に持たせた値 (--mail-sb) をつまみが引き継ぐ形にしている
 * (html:hover をスクロールバーに直接掛けても、表示が切り替わらないため)。
 * 本文の背景は白に固定しているので、色も明るい画面用に固定する。
 */
const BODY_SCROLLBAR_STYLE = [
  '<style>@property --mail-sb{syntax:"<color>";inherits:true;initial-value:transparent}',
  "html{--mail-sb:transparent;transition:--mail-sb .5s ease-out}",
  "html:hover{--mail-sb:rgb(0 0 0/.35);transition-duration:.1s}",
  "@supports selector(::-webkit-scrollbar){",
  "::-webkit-scrollbar{width:12px;height:12px;background:transparent}",
  "::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}",
  "::-webkit-scrollbar-thumb{min-height:36px;min-width:36px;border:solid transparent;border-width:2px 2px 2px 4px;border-radius:999px;background-color:var(--mail-sb);background-clip:content-box}",
  "::-webkit-scrollbar-thumb:horizontal{border-width:4px 2px 2px}",
  "::-webkit-scrollbar-thumb:hover,::-webkit-scrollbar-thumb:active{border-width:2px;background-color:rgb(0 0 0/.5)}}",
  "@supports not selector(::-webkit-scrollbar){*{scrollbar-width:thin;scrollbar-color:var(--mail-sb) transparent}}",
  "</style>",
].join("");

/**
 * メール本文の HTML を iframe に入れるための文書。
 * CSP で外部への通信をすべて止め、開封を知らせる追跡画像なども読み込ませない。
 * allowRemoteImages が true のときだけ、https の画像の読み込みを許可する
 * (スクリプト、フォント、外部のスタイルシートなどは引き続き止める)。
 */
export function buildSrcDoc(
  html: string,
  allowRemoteImages = false,
  /** 本文のフォント、大きさ、行間 (設定で変えられる)。メール側の指定があれば、そちらが使われる。 */
  style = "font-family:system-ui,sans-serif;font-size:14px;line-height:1.6",
  /** 追加のスタイルの規則 (等幅の部分のフォントなど)。メール側のスタイルより前に置く。 */
  extraCss = "",
  /** フォントのファイルを読み込んでよいオリジン (Android アプリで端末のフォントを使うとき)。 */
  fontSrc = "",
  /**
   * 読み込む Web フォントのスタイルシート (設定で選んだフォントが端末に無いとき)。
   * 決まった Web フォント (WEB_FONTS) のものだけを通す。
   */
  webFonts: readonly string[] = [],
): string {
  const imgSrc = allowRemoteImages ? "data: https:" : "data:";
  const stylesheets = webFonts.filter(isWebFontStylesheet);
  const fontOrigins = [
    ...(/^https:\/\/[a-z0-9.-]+(:\d+)?$/.test(fontSrc) ? [fontSrc] : []),
    ...(stylesheets.length > 0 ? WEB_FONT_FILE_ORIGINS : []),
  ];
  const fontPolicy =
    fontOrigins.length > 0 ? `; font-src ${fontOrigins.join(" ")}` : "";
  const stylePolicy =
    stylesheets.length > 0 ? ` ${WEB_FONT_STYLE_ORIGINS.join(" ")}` : "";
  return [
    "<!doctype html><html><head>",
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'${stylePolicy}; img-src ${imgSrc}${fontPolicy}">`,
    // 画像を読み込むときに、このアプリの URL を相手のサーバーへ伝えない。
    '<meta name="referrer" content="no-referrer">',
    '<base target="_blank">',
    '<meta charset="utf-8">',
    // 縦のスクロールは外側 (メール表示) で行うので、枠の中には縦のバーを出さない。
    // 高さは BodyFrame が中身に合わせる。
    // html と body の高さの指定 (100% など) は外す。残すと、枠を伸ばすたびに中身も伸びて高さが定まらない。
    // メール側が同じ指定を !important で書いていても負けないよう、セレクターを強くする
    // (:not(#_) は ID 1 つ分の強さになる。同じ強さだと、後ろにあるメール側の指定が勝つ)。
    ...stylesheets.map(
      (url) => `<link rel="stylesheet" href="${url.replaceAll("&", "&amp;")}">`,
    ),
    `<style>html{background:#fff;color:#111;overflow-y:hidden}html:not(#_),html:not(#_)>body{height:auto!important}body{margin:16px;${style};overflow-wrap:anywhere}img{max-width:100%;height:auto}${extraCss}</style>`,
    // パソコンだけ。スマホやタブレットは OS のバーのまま (アプリ側の globals.css と同じ)。
    typeof document !== "undefined" &&
    document.documentElement.hasAttribute(DESKTOP_SCROLLBARS_ATTRIBUTE)
      ? BODY_SCROLLBAR_STYLE
      : "",
    // デスクトップ版では、本文の画像やリンクもつかんで引っ張れないようにする (アプリの画面と同じ)。
    typeof document !== "undefined" &&
    document.documentElement.hasAttribute("data-desktop")
      ? "<style>img,a{-webkit-user-drag:none}</style>"
      : "",
    "</head><body>",
    html,
    "</body></html>",
  ].join("");
}

type ReplyMode = Exclude<ComposeMode, "new">;

/**
 * メールを迷惑メールとして扱うか。folder は迷惑メールのフォルダにある、trash は迷惑メールの
 * フォルダからごみ箱へ移したもの (どちらも外部の画像とリンクを無効にする)。
 */
type JunkState = false | "folder" | "trash";

type Props = {
  /** 開いたメール。会話 (スレッド) がある場合は、その会話全体を表示する。 */
  messageId: string;
  /** 会話の全体ではなく、このメール 1 通だけを表示する (一覧で会話を広げて選んだとき)。 */
  single?: boolean;
  /** 1 通だけを表示しているときに、会話の全体の表示へ切り替える。 */
  onShowThread?: () => void;
  /** 値が変わると、表示を保ったまま取得し直す (同期による更新の反映)。 */
  refreshKey: number;
  /**
   * 一覧にあるこの会話の行。既読やスターは操作した直後からここに反映されるので、
   * 表示にはこちらを優先して使う。一覧に無ければ null。
   */
  summary: MessageSummary | null;
  /** 見出しに、どのアカウントのどのフォルダのメールかを出すために使う。 */
  accounts: Account[];
  mailboxes: MailboxSummary[];
  onAction: ActionHandler;
  /** 値が増えると、移動先のメニューを開く (ショートカットキー用)。 */
  moveRequest: number;
  /** count が増えると、表示中のメールへの返信・転送を始める (ショートカットキー用)。 */
  composeRequest: { count: number; mode: ReplyMode } | null;
  /** 返信・全員に返信・転送を始める。text は、本文の下の返信欄に書いてあった文章。 */
  onCompose: (mode: ReplyMode, message: MessageDetail, text?: string) => void;
  /** 本文の下の返信欄から、そのまま返信を送る。送れたら true。 */
  onQuickReply: (message: MessageDetail, text: string) => Promise<boolean>;
  /** 差出人や宛先のプロフィールカードから、そのアドレスのメールを検索する。 */
  onSearchAddress: (address: Address) => void;
  /** プロフィールカードから、そのアドレス宛てのメールを書き始める。accountId は開いているメールのアカウント。 */
  onComposeTo: (address: Address, accountId: string) => void;
  /** 連絡先ごと、会話ごとの署名 (設定済みかどうかの表示に使う)。 */
  signatureRules: readonly SignatureRule[];
  /** プロフィールカードから、そのアドレス宛てのメールに使う署名を決める。 */
  onContactSignature: (address: Address, accountId: string) => void;
  /** 開いている会話への返信・転送に使う署名を決める。 */
  onThreadSignature: (thread: {
    accountId: string;
    threadKey: string;
    subject: string;
  }) => void;
  onBack: () => void;
  /** メールだけを出すウィンドウ。一覧に戻るボタンを出さず、件名をタイトルバーに出す。 */
  standalone?: boolean;
  /** 一覧で前 (-1) や次 (1) にあるメールを開く。 */
  onStep: (step: 1 | -1) => void;
  /** 一覧の前や次に、開けるメールがあるか。 */
  canStep: { previous: boolean; next: boolean };
  /** 一覧の前や次にあるメール。スワイプで移るときに、今のメールと横に並べて出す。 */
  neighbors?: {
    previous: MessageNeighbor | null;
    next: MessageNeighbor | null;
  };
  /** メールが削除されていた場合に呼ぶ。 */
  onMissing: () => void;
  /** ツールバーの右端に置くもの (広い画面の検索欄)。 */
  toolbarEnd?: ReactNode;
  /** nonce が変わると、メールの中の検索を text で開く (検索欄の候補やショートカットキーから)。 */
  findRequest?: { text: string; nonce: number } | null;
  /** 値が増えると、表示しているメールを印刷する (デスクトップ版の Ctrl+P)。 */
  printRequest?: number;
  /** 値が増えると、表示しているメールのソースを開く (デスクトップ版の Ctrl+U)。 */
  sourceRequest?: number;
  /**
   * メールを表示する部分で返信を書いているときに、作成画面の下に元の会話として出す
   * (Outlook と同じ)。操作用のツールバーと簡易返信欄は出さず、会話は新しい順に並べる。
   */
  beneathCompose?: boolean;
};

/** 一覧で、開いているメールの前や次にあるメール。 */
export type MessageNeighbor = {
  messageId: string;
  /** 会話の全体ではなく、このメール 1 通だけを表示する。 */
  single: boolean;
  /** 一覧にある、このメールの会話の行。 */
  summary: MessageSummary;
};

type State =
  | { status: "loading" }
  | { status: "error" }
  /** thread は会話のメッセージ (古い順)。1 通だけのメールでは 1 件。 */
  /** size は会話全体の通数 (1 通だけを表示しているときも、会話全体を数える)。 */
  | { status: "ready"; thread: ThreadMessage[]; size: number };

/** 利用者のアカウントのアドレス (小文字)。自分が送ったメールかを見分けるのに使う。 */
const OwnAddressesContext = createContext<ReadonlySet<string>>(new Set());

/** 送信済みと下書きのフォルダの ID。自分が送ったメール (差出人に自分の写真を出してよい) を見分ける。 */
const OwnMailboxesContext = createContext<ReadonlySet<string>>(new Set());

/** 自分が送ったメール (下書き、送信済みか下書きのフォルダにあるもの) か。 */
function useSentByMe(message: {
  draft: boolean;
  mailboxIds: readonly string[];
}): boolean {
  const ownMailboxes = useContext(OwnMailboxesContext);
  return message.draft || message.mailboxIds.some((id) => ownMailboxes.has(id));
}

export function MessageView({
  messageId,
  single = false,
  onShowThread,
  refreshKey,
  summary,
  accounts,
  mailboxes,
  onAction,
  moveRequest,
  composeRequest,
  onCompose,
  onQuickReply,
  onSearchAddress,
  onComposeTo,
  signatureRules,
  onContactSignature,
  onThreadSignature,
  onBack,
  standalone = false,
  onStep,
  canStep,
  neighbors,
  onMissing,
  toolbarEnd,
  findRequest,
  printRequest = 0,
  sourceRequest = 0,
  beneathCompose = false,
}: Props) {
  /** メールの中の検索。開いていなければ null。 */
  const [find, setFind] = useState<{ text: string; request: number } | null>(
    null,
  );
  const handledFind = useRef(findRequest?.nonce ?? 0);
  useEffect(() => {
    if (!findRequest || findRequest.nonce === handledFind.current) return;
    handledFind.current = findRequest.nonce;
    setFind((current) => ({
      text: findRequest.text || current?.text || "",
      request: (current?.request ?? 0) + 1,
    }));
  }, [findRequest]);
  const openFind = () =>
    setFind((current) => ({
      text: current?.text ?? "",
      request: (current?.request ?? 0) + 1,
    }));
  const contentRef = useRef<HTMLDivElement>(null);
  // 控えてある会話があれば、読み込み中の表示を挟まずに最初から表示する。
  const [initial] = useState(() =>
    initialView(messageId, summary?.mailboxId ?? null, single),
  );
  const [state, setState] = useState<State>(initial.state);
  /** 会話の中で、本文を開いているメッセージ。 */
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(
    initial.expanded,
  );
  // 同じメールでも、会話の全体と 1 通だけの表示は別のものとして扱う。
  const viewKey = `${messageId}:${single}`;
  const [shownId, setShownId] = useState(viewKey);
  if (shownId !== viewKey) {
    // 別のメールを選んだら、前の本文を出したままにしない。
    setShownId(viewKey);
    const next = initialView(messageId, summary?.mailboxId ?? null, single);
    setState(next.state);
    setExpanded(next.expanded);
    setFind(null);
  }

  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  const onActionRef = useRef(onAction);
  onActionRef.current = onAction;
  /** 開いているメールについて、これまでに会話の中で見たメッセージと、既読にしたかどうか。 */
  const session = useRef({
    messageId: viewKey,
    known: new Set<string>(),
    markedRead: false,
  });
  /** 取得済みの本文。返信・転送の元にする。 */
  const details = useRef(new Map<string, MessageDetail>());
  const preferences = usePreferences();
  const preferencesRef = useRef(preferences);
  const printDateStyle = useDateStyle();
  const handledPrint = useRef(printRequest);
  // 印刷を頼まれたら、本文を開いているメール (無ければ最新の 1 通) を、表示しているとおりに印刷する。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 印刷は printRequest が増えたときだけ行う
  useEffect(() => {
    if (printRequest === handledPrint.current) return;
    handledPrint.current = printRequest;
    if (state.status !== "ready") return;
    const opened = state.thread.filter((item) => expanded.has(item.id));
    const targets = opened.length > 0 ? opened : state.thread.slice(-1);
    /** 外部の画像を表示しているか (本文の枠の CSP で分かる)。すべてのメールで表示しているときだけ印刷にも入れる。 */
    let remoteImages = true;
    const messages = targets.map((item): PrintableMessage => {
      const detail = details.current.get(item.id);
      // 表示している本文の枠から取る (取得済みの埋め込み画像や、表示を許した外部の画像が入っている)。
      const frame = contentRef.current?.querySelector<HTMLIFrameElement>(
        `[data-message-print="${CSS.escape(item.id)}"] iframe`,
      );
      const shown = frame?.contentDocument ?? null;
      const shownHtml = shown?.body?.innerHTML || null;
      const policy =
        shown
          ?.querySelector('meta[http-equiv="Content-Security-Policy"]')
          ?.getAttribute("content") ?? "";
      if (!policy.includes("img-src data: https:")) remoteImages = false;
      const listed = detail
        ? splitAttachments(detail.bodyHtml, detail.attachments).listed
        : [];
      return {
        subject: detail?.subject ?? item.subject,
        from: detail?.from ?? item.from,
        to: detail?.to ?? item.to,
        cc: detail?.cc ?? item.cc,
        date: formatFullDate(item.receivedAt, printDateStyle),
        bodyHtml: shownHtml ?? detail?.bodyHtml ?? null,
        bodyText: detail?.bodyText ?? item.snippet,
        attachments: listed.map((file) => file.filename || "(名前なし)"),
      };
    });
    printHtml(
      buildPrintDocument(messages, {
        allowRemoteImages: remoteImages,
        bodyStyle: bodyStyle(preferences),
      }),
    );
  }, [printRequest]);

  /**
   * メールのソースを開く。会話では、本文を開いているうちの最新のメール (無ければ最新の 1 通)。
   * 会話の中の特定のメールは、その見出しの右クリックから開く。
   */
  const showSource = () => {
    if (state.status !== "ready") return;
    const opened = state.thread.filter((item) => expanded.has(item.id));
    const target = opened.at(-1) ?? state.thread.at(-1);
    if (target) openMessageSource({ id: target.id, subject: target.subject });
  };
  const handledSource = useRef(sourceRequest);
  // biome-ignore lint/correctness/useExhaustiveDependencies: ソースは sourceRequest が増えたときだけ開く
  useEffect(() => {
    if (sourceRequest === handledSource.current) return;
    handledSource.current = sourceRequest;
    showSource();
  }, [sourceRequest]);

  preferencesRef.current = preferences;
  const swipeSettings = useSwipeSettings();
  /** 値が増えると、移動先のメニューを開く (スワイプで「フォルダを選んで移動」をしたとき)。 */
  const [swipeMove, setSwipeMove] = useState(0);
  /** 「少し待ってから既読にする」設定での待ち時間。別のメールへ移るか閉じたら取り消す。 */
  const readTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  // biome-ignore lint/correctness/useExhaustiveDependencies: 開いているメールが変わるたびに取り消す
  useEffect(() => () => clearTimeout(readTimer.current), [viewKey]);

  /** 最後に取得したときの refreshKey。変わっていたら、控えがあってもサーバーから取り直す。 */
  const fetchedRefreshKey = useRef(refreshKey);

  // 控えを表示するときに、読み込み中の表示を一度も描かないよう、描画の前に行う。
  useLayoutEffect(() => {
    const controller = new AbortController();
    const refreshed = fetchedRefreshKey.current !== refreshKey;
    fetchedRefreshKey.current = refreshKey;
    if (session.current.messageId !== viewKey) {
      session.current = {
        messageId: viewKey,
        known: new Set(),
        markedRead: false,
      };
    }
    const mailboxId = summaryRef.current?.mailboxId ?? null;
    /** サーバーからの応答を反映したか (それより後に届いた端末の控えは使わない)。 */
    let settled = false;
    /**
     * 会話を表示する。markable が false (端末の控えなど、古いかもしれない内容) のときは、
     * 既読にする処理はサーバーからの応答を待って行う (ほかの端末で読んだメールを既読にし直さない)。
     */
    const apply = (all: ThreadMessage[], markable: boolean) => {
      const thread = single
        ? all.filter((message) => message.id === messageId)
        : all;
      if (thread.length === 0) {
        onMissing();
        return;
      }
      const current = session.current;
      const last = thread.at(-1);
      // 初めて見るメッセージのうち、未読のものと最新のものは本文を開いておく。
      // (自分で閉じたものは、取得し直しても閉じたままにする。)
      const open = thread
        .filter(
          (message) =>
            !current.known.has(message.id) &&
            (!message.seen || message.id === last?.id),
        )
        .map((message) => message.id);
      for (const message of thread) current.known.add(message.id);
      if (open.length > 0) {
        setExpanded((ids) =>
          open.every((id) => ids.has(id)) ? ids : new Set([...ids, ...open]),
        );
      }
      setState((previous) =>
        previous.status === "ready" &&
        previous.size === all.length &&
        sameThread(previous.thread, thread)
          ? previous
          : { status: "ready", thread, size: all.length },
      );

      // 開いたら既読にする (1 回だけ。あとから未読に戻した場合は、そのままにする)。
      // 設定によって、すぐに、少し待ってから、または自動では既読にしない。
      if (current.markedRead || !markable) return;
      const { markRead, markReadDelay } = preferencesRef.current;
      if (markRead === "never") return;
      current.markedRead = true;
      const mark = () => {
        // 1 通だけを表示しているときは、会話のほかのメールは既読にしない。
        const row = single ? null : summaryRef.current;
        const unread = thread
          .filter((message) => !message.seen)
          .map((message) => message.id);
        if (unread.length > 0 || (row && !row.seen)) {
          onActionRef.current(
            [...new Set([...(row?.threadMessageIds ?? []), ...unread])],
            { action: "set_flags", seen: true },
          );
        }
      };
      if (markRead === "immediately") mark();
      else {
        readTimer.current = setTimeout(() => {
          // 待っている間に別のメールへ移っていたら、既読にしない。
          if (session.current === current) mark();
        }, markReadDelay * 1000);
      }
    };

    // 控え (前に取得した内容、端末の保存先) があれば、サーバーの応答を待たずにまず表示する。
    const memo = peekThread(messageId, mailboxId);
    const fresh = !refreshed && isFresh(memo);
    if (memo) apply(memo.value, fresh);
    if (fresh) return () => controller.abort();
    if (!memo && !refreshed) {
      void loadSavedThread(messageId, mailboxId, summaryRef.current).then(
        (saved) => {
          if (saved && !settled && !controller.signal.aborted)
            apply(saved, false);
        },
      );
    }
    // 会話の取得と並行して、開くことになる本文も取りに行く (会話が届いてから頼むと、往復が 2 回になる)。
    if (!refreshed && summaryRef.current) {
      warmConversation(summaryRef.current);
    }
    getThread(messageId, mailboxId, controller.signal)
      .then((all) => {
        settled = true;
        apply(all, true);
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (error instanceof ApiError && error.status === 404) {
          onMissing();
          return;
        }
        // 再取得の失敗では、表示中の内容を消さない。
        setState((current) =>
          current.status === "ready" ? current : { status: "error" },
        );
      });
    return () => controller.abort();
  }, [messageId, single, viewKey, refreshKey, onMissing]);

  const thread = state.status === "ready" ? state.thread : null;
  /** 返信・転送の元にするメッセージ (会話の最新)。 */
  const replyTargetId = thread?.at(-1)?.id ?? null;
  const onComposeRef = useRef(onCompose);
  onComposeRef.current = onCompose;
  /** 返信・転送の元にするメッセージの本文。未取得 (本文を閉じている) なら取得する。 */
  const loadReplyTarget = async (): Promise<MessageDetail | null> => {
    if (!replyTargetId) return null;
    return (
      details.current.get(replyTargetId) ??
      // 取得できなければ始めない。もう一度押せばやり直せる。
      (await getMessage(replyTargetId).catch(() => null))
    );
  };
  const compose = (mode: ReplyMode, text?: string) => {
    void loadReplyTarget().then((message) => {
      if (message) onComposeRef.current(mode, message, text);
    });
  };
  const quickReply = async (text: string) => {
    const message = await loadReplyTarget();
    return message ? onQuickReply(message, text) : false;
  };
  const composeRef = useRef(compose);
  composeRef.current = compose;

  // ショートカットキーからの返信・転送。会話を読み込み終えているときだけ始める。
  const handledCompose = useRef(composeRequest?.count ?? 0);
  useEffect(() => {
    if (!composeRequest || composeRequest.count === handledCompose.current) {
      return;
    }
    handledCompose.current = composeRequest.count;
    if (replyTargetId) composeRef.current(composeRequest.mode);
  }, [composeRequest, replyTargetId]);

  /** 既読やスターの操作を、表示中の内容にもすぐ反映する (1 通だけの表示は、一覧の行の値を使えないため)。 */
  const act: Props["onAction"] = (ids, input, options) => {
    if (input.action === "set_flags") {
      const targets = new Set(ids);
      setState((current) =>
        current.status === "ready"
          ? {
              ...current,
              thread: current.thread.map((message) =>
                targets.has(message.id)
                  ? {
                      ...message,
                      seen: input.seen ?? message.seen,
                      flagged: input.flagged ?? message.flagged,
                    }
                  : message,
              ),
            }
          : current,
      );
    }
    onAction(ids, input, options);
  };
  // 一覧の行は会話全体を表すので、1 通だけの表示では使わない。
  const row = single ? null : summary;
  const profile: ProfileActions = {
    onSearch: onSearchAddress,
    onCompose: (address) => {
      const accountId = thread?.[0]?.accountId;
      if (accountId) onComposeTo(address, accountId);
    },
    onSignature: (address) => {
      const accountId = thread?.[0]?.accountId;
      if (accountId) onContactSignature(address, accountId);
    },
    hasSignature: (address) =>
      findContactRule(signatureRules, address.address) !== null,
  };
  const handleDetail = (message: MessageDetail) => {
    details.current.set(message.id, message);
  };
  const first = thread?.[0];
  const last = thread?.at(-1);
  // 会話のキー。端末に保存してあった古い内容には無いので、一覧の行からも探す。
  const threadKey = first?.threadKey ?? summary?.threadKey ?? null;
  /** 会話のアカウントと件名。読み込み中は一覧の行の値を使う。 */
  const conversation = first ?? row ?? null;

  const { mailboxId, mailbox, inJunk, meta } = describeLocation({
    thread,
    summary,
    single,
    accounts,
    mailboxes,
  });
  const accountMailboxes = mailboxes.filter(
    (item) => item.accountId === first?.accountId,
  );
  // 1 通だけを表示しているときに出す、会話の全体への入り口。
  const threadLink = single &&
    onShowThread &&
    state.status === "ready" &&
    state.size > 1 && (
      <ThreadBanner size={state.size} onShowThread={onShowThread} />
    );
  const own = new Set(accounts.map((item) => item.email.toLowerCase()));
  const ownMailboxes = new Set(
    mailboxes
      .filter(
        (item) => item.specialUse === "sent" || item.specialUse === "drafts",
      )
      .map((item) => item.id),
  );
  const quickReplyBox =
    preferences.quickReply &&
    !beneathCompose &&
    last &&
    quickReplyFor(last, accounts, own, {
      onSend: quickReply,
      onExpand: (text) => compose("reply", text),
    });

  // 開いているメールの左右のスワイプ。設定で、前後のメールへ移るか、一覧の行と同じ操作にする。
  const toolbarMailboxId = single ? mailboxId : (row?.mailboxId ?? null);
  const targetIds = row?.threadMessageIds ?? [messageId];
  const actionSide = (
    action: SwipeSettings["left"],
  ): MessageSwipeSide | null => {
    if (!thread || !first) return null;
    const outcome = resolveSwipe(
      action,
      {
        seen: row?.seen ?? thread.every((message) => message.seen),
        flagged: row?.flagged ?? thread.some((message) => message.flagged),
        mailboxId: toolbarMailboxId ?? "",
      },
      accountMailboxes,
    );
    if (!outcome) return null;
    const { input } = outcome;
    return {
      label: outcome.label,
      ...swipeLooks[outcome.kind],
      exits: outcome.removes,
      run: () => {
        if (!input) {
          setSwipeMove((count) => count + 1);
          return;
        }
        // スターは、付けるときは 1 通に、外すときは対象のすべてから外す (ツールバーと同じ)。
        const ids =
          outcome.kind === "star" ? [row?.id ?? messageId] : targetIds;
        if (!outcome.removes) {
          act(ids, input);
          return;
        }
        // 表示中のメールは一覧から無くなるので、続けて読めるよう隣のメールを開く。
        // 完全な削除は確認を出すので、削除を確定してから移る。
        act(ids, input, {
          onDone: () => {
            if (canStep.next) onStep(1);
            else if (canStep.previous) onStep(-1);
            else onBack();
          },
        });
      },
    };
  };
  const swipeSides: {
    left: MessageSwipeSide | null;
    right: MessageSwipeSide | null;
  } =
    preferences.messageSwipe === "navigate"
      ? {
          left: canStep.next
            ? {
                label: "次のメール",
                icon: ChevronRightIcon,
                color: "bg-muted text-foreground",
                exits: true,
                run: () => onStep(1),
              }
            : null,
          right: canStep.previous
            ? {
                label: "前のメール",
                icon: ChevronLeftIcon,
                color: "bg-muted text-foreground",
                exits: true,
                run: () => onStep(-1),
              }
            : null,
        }
      : preferences.messageSwipe === "actions"
        ? {
            left: actionSide(swipeSettings.left),
            right: actionSide(swipeSettings.right),
          }
        : { left: null, right: null };
  // 前後のメールへ移るスワイプでは、移る先のメールを今のメールと横に並べて、指に合わせて動かす。
  const peekOf = (neighbor: MessageNeighbor | null | undefined) =>
    neighbor
      ? {
          key: `${neighbor.messageId}:${neighbor.single}`,
          node: (
            <MessagePeek
              neighbor={neighbor}
              refreshKey={refreshKey}
              accounts={accounts}
              mailboxes={mailboxes}
              quickReply={preferences.quickReply}
            />
          ),
        }
      : null;
  const swipePeeks =
    preferences.messageSwipe === "navigate" && neighbors
      ? {
          left: swipeSides.left ? peekOf(neighbors.next) : null,
          right: swipeSides.right ? peekOf(neighbors.previous) : null,
        }
      : undefined;

  // メールだけを出すウィンドウでは、件名をタブの題名とタイトルバーに出す (「件名 - Orbit Mail」)。
  const windowName = first ? first.subject || "(件名なし)" : null;
  usePageTitle(standalone ? windowName : null, PAGE_TITLE_PRIORITY.window);

  return (
    <OwnAddressesContext.Provider value={own}>
      <OwnMailboxesContext.Provider value={ownMailboxes}>
        <div className="flex min-h-0 flex-1 flex-col">
          {/* 一覧の見出しと高さを揃えた、操作用のツールバー。 */}
          <div
            data-titlebar={beneathCompose ? undefined : ""}
            hidden={beneathCompose}
            className="flex h-14 shrink-0 items-center gap-1 border-b px-2 sm:px-4"
          >
            {/* デスクトップ版のメールだけのウィンドウでは、この行がタイトルバーになるので、左端にアプリのアイコンを出す。 */}
            {standalone && (
              <OrbitMark
                product="mail"
                className="mr-2 ml-1 hidden size-4 in-[[data-desktop]]:block"
              />
            )}
            {!standalone && (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label="一覧に戻る"
                onClick={onBack}
                className="lg:hidden"
              >
                <ArrowLeftIcon />
              </Button>
            )}
            {/* 読み込み中も一覧の行の値で出しておく (別のメールへ移るたびに作り直さない)。 */}
            {((thread && first) || row) && (
              <MessageToolbar
                accountId={first?.accountId ?? row?.accountId ?? ""}
                // 会話のうち、表示中のフォルダにある分をまとめて操作する。
                targetIds={targetIds}
                starId={row?.id ?? messageId}
                mailboxId={toolbarMailboxId}
                seen={
                  row?.seen ?? thread?.every((message) => message.seen) ?? true
                }
                flagged={
                  row?.flagged ??
                  thread?.some((message) => message.flagged) ??
                  false
                }
                moveRequest={moveRequest + swipeMove}
                onAction={act}
                onCompose={compose}
                onFind={openFind}
                onSource={thread && first ? showSource : null}
                fitMessageId={thread?.length === 1 && first ? first.id : null}
                signatureSet={
                  threadKey !== null &&
                  conversation !== null &&
                  findThreadRule(
                    signatureRules,
                    conversation.accountId,
                    threadKey,
                  ) !== null
                }
                onSignature={
                  threadKey === null || conversation === null
                    ? null
                    : () =>
                        onThreadSignature({
                          accountId: conversation.accountId,
                          threadKey,
                          subject: conversation.subject,
                        })
                }
              />
            )}
            {toolbarEnd}
            {/* メールだけのウィンドウでは、右上に (メイン画面の検索欄と同じ見た目で) このメールの中を探す欄を置く。 */}
            {standalone && (
              <MessageFindField
                rootRef={contentRef}
                initialText={find?.text ?? ""}
                request={find?.request ?? 0}
                className="ml-auto"
              />
            )}
          </div>
          {find && !standalone && (
            <MessageFindBar
              rootRef={contentRef}
              initialText={find.text}
              request={find.request}
              onClose={() => setFind(null)}
            />
          )}
          {/* デスクトップ版で文字を選べる範囲 (それ以外の画面の文字は選べない。globals.css)。 */}
          <div
            ref={contentRef}
            className="flex min-h-0 flex-1 flex-col"
            data-selectable
          >
            <MessageSwipe
              left={swipeSides.left}
              right={swipeSides.right}
              wheel={preferences.trackpadSwipe}
              resetKey={viewKey}
              peeks={swipePeeks}
            >
              {state.status === "loading" ? (
                <MessageSkeleton />
              ) : state.status === "error" || !first ? (
                <p
                  role="alert"
                  className="p-4 text-muted-foreground text-sm sm:p-6"
                >
                  メールを読み込めませんでした。
                </p>
              ) : state.thread.length === 1 ? (
                <>
                  {threadLink}
                  <LoadedMessage
                    // 別のメールを開いたら、スクロール位置を先頭に戻す。
                    key={first.id}
                    id={first.id}
                    refreshKey={refreshKey}
                    meta={meta}
                    mailbox={mailbox}
                    junk={inJunk(first)}
                    profile={profile}
                    onDetail={handleDetail}
                  />
                  {quickReplyBox}
                </>
              ) : (
                <div className="min-h-0 flex-1 overflow-y-auto">
                  <header
                    data-find-scope=""
                    className="flex flex-col gap-2 border-b p-4 sm:p-6"
                  >
                    <h2 className="font-semibold text-xl leading-snug">
                      {first.subject || "(件名なし)"}
                    </h2>
                    {meta}
                  </header>
                  <ol>
                    {/* 作成画面の下に出すときは、返信のもとになる新しいメールが上に来るよう新しい順に並べる。 */}
                    {(beneathCompose
                      ? [...state.thread].reverse()
                      : state.thread
                    ).map((message) => (
                      <ThreadItem
                        key={message.id}
                        message={message}
                        expanded={expanded.has(message.id)}
                        refreshKey={refreshKey}
                        junk={inJunk(message)}
                        profile={profile}
                        onToggle={() =>
                          setExpanded((ids) => {
                            const next = new Set(ids);
                            if (!next.delete(message.id)) next.add(message.id);
                            return next;
                          })
                        }
                        onDetail={handleDetail}
                      />
                    ))}
                  </ol>
                  {quickReplyBox}
                </div>
              )}
            </MessageSwipe>
          </div>
        </div>
      </OwnMailboxesContext.Provider>
    </OwnAddressesContext.Provider>
  );
}

/** 隣のメールの表示では、宛先などの名前から何も始めない (操作できない表示なので)。 */
const PEEK_PROFILE: ProfileActions = {};

/**
 * スワイプで移る先のメールを、開いたときと同じ見た目で出す (操作はできない)。
 * 控えてある会話と本文を使い、無ければ取得する (取得した内容は、移ったあとの表示でも使われる)。
 */
function MessagePeek({
  neighbor,
  refreshKey,
  accounts,
  mailboxes,
  quickReply,
}: {
  neighbor: MessageNeighbor;
  refreshKey: number;
  accounts: Account[];
  mailboxes: MailboxSummary[];
  /** 本文の下に返信欄を出す設定か。 */
  quickReply: boolean;
}) {
  const { messageId, single, summary } = neighbor;
  const mailboxId = summary.mailboxId;
  const [all, setAll] = useState<ThreadMessage[] | null>(
    () => peekThread(messageId, mailboxId)?.value ?? null,
  );
  const summaryRef = useRef(summary);
  summaryRef.current = summary;
  useEffect(() => {
    const memo = peekThread(messageId, mailboxId);
    if (memo) {
      setAll(memo.value);
      return;
    }
    const controller = new AbortController();
    let settled = false;
    void loadSavedThread(messageId, mailboxId, summaryRef.current).then(
      (saved) => {
        if (saved && !settled && !controller.signal.aborted) setAll(saved);
      },
    );
    getThread(messageId, mailboxId, controller.signal).then(
      (loaded) => {
        settled = true;
        setAll(loaded);
      },
      () => {},
    );
    return () => controller.abort();
  }, [messageId, mailboxId]);

  const thread = all
    ? single
      ? all.filter((message) => message.id === messageId)
      : all
    : null;
  // 本文を開いておくのは、開いたときと同じく未読のものと最新のもの。
  const last = thread?.at(-1);
  const expanded = new Set(
    (thread ?? [])
      .filter((message) => !message.seen || message.id === last?.id)
      .map((message) => message.id),
  );
  const { mailbox, inJunk, meta } = describeLocation({
    thread,
    summary,
    single,
    accounts,
    mailboxes,
  });
  const own = useContext(OwnAddressesContext);
  const noop = () => {};
  const quickReplyBox =
    quickReply &&
    last &&
    quickReplyFor(last, accounts, own, {
      onSend: async () => false,
      onExpand: noop,
    });
  const first = thread?.[0];
  if (!thread || !first) return <MessageSkeleton />;
  if (thread.length === 1) {
    return (
      <>
        {single && all && all.length > 1 && (
          <ThreadBanner size={all.length} onShowThread={noop} />
        )}
        <LoadedMessage
          key={first.id}
          id={first.id}
          refreshKey={refreshKey}
          meta={meta}
          mailbox={mailbox}
          junk={inJunk(first)}
          profile={PEEK_PROFILE}
          onDetail={noop}
        />
        {quickReplyBox}
      </>
    );
  }
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <header className="flex flex-col gap-2 border-b p-4 sm:p-6">
        <h2 className="font-semibold text-xl leading-snug">
          {first.subject || "(件名なし)"}
        </h2>
        {meta}
      </header>
      <ol>
        {thread.map((message) => (
          <ThreadItem
            key={message.id}
            message={message}
            expanded={expanded.has(message.id)}
            refreshKey={refreshKey}
            junk={inJunk(message)}
            profile={PEEK_PROFILE}
            onToggle={noop}
            onDetail={noop}
          />
        ))}
      </ol>
      {quickReplyBox}
    </div>
  );
}

/** 見出しの下に出す、メールのある場所 (アカウントとフォルダ) と、メールが迷惑メールのフォルダにあるか。 */
function describeLocation({
  thread,
  summary,
  single,
  accounts,
  mailboxes,
}: {
  thread: ThreadMessage[] | null;
  summary: MessageSummary | null;
  single: boolean;
  accounts: Account[];
  mailboxes: MailboxSummary[];
}) {
  const first = thread?.[0];
  const last = thread?.at(-1);
  const row = single ? null : summary;
  // 見出しの下に出す、メールのある場所 (アカウントとフォルダ)。
  const account = accounts.find((item) => item.id === first?.accountId);
  // 1 通だけの表示では、そのメールのあるフォルダ (一覧のフォルダにあれば、そちら)。
  const mailboxId =
    row?.mailboxId ??
    (summary && last?.mailboxIds.includes(summary.mailboxId)
      ? summary.mailboxId
      : (last?.mailboxIds[0] ?? null));
  const mailbox = mailboxes.find((item) => item.id === mailboxId);
  /**
   * メール自身が迷惑メールとして扱われるか (外部の画像とリンクを無効にする)。統合フォルダや検索から
   * 開いたときも、一覧のフォルダではなく、そのメールのあるフォルダの役割で決める。
   * 迷惑メールのフォルダにあるもののほか、迷惑メールのフォルダから (受信トレイなどを経ずに)
   * ごみ箱へ移したメール (junked) も同じ扱いにする。
   * フォルダが分からない (端末の控えの古い内容など) ときは、迷惑メールでないものとして扱う。
   */
  const junkIds = new Set(
    mailboxes
      .filter((item) => item.specialUse === "junk")
      .map((item) => item.id),
  );
  const trashIds = new Set(
    mailboxes
      .filter((item) => item.specialUse === "trash")
      .map((item) => item.id),
  );
  const inJunk = (message: ThreadMessage): JunkState => {
    const ids =
      message.mailboxIds.length > 0
        ? message.mailboxIds
        : summary?.threadMessageIds?.includes(message.id)
          ? [summary.mailboxId]
          : [];
    if (ids.some((id) => junkIds.has(id))) return "folder";
    if (message.junked === true && ids.some((id) => trashIds.has(id)))
      return "trash";
    return false;
  };
  const place = [
    account ? account.displayName || account.email : null,
    mailbox ? mailboxLabel(mailbox) : null,
    thread && thread.length > 1 ? `${thread.length} 通のやり取り` : null,
  ].filter(Boolean);
  const meta = place.length > 0 && (
    <p className="flex items-center gap-2 text-muted-foreground text-xs">
      {account && <AccountListMark accounts={accounts} account={account} />}
      <span className="min-w-0 truncate">{place.join(" · ")}</span>
    </p>
  );
  return { mailboxId, mailbox, inJunk, meta };
}

/** 1 通だけを表示しているときに出す、会話の全体への入り口。 */
function ThreadBanner({
  size,
  onShowThread,
}: {
  size: number;
  onShowThread: () => void;
}) {
  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-muted/50 px-4 py-1.5 text-muted-foreground text-xs sm:px-6">
      <MessagesSquareIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        {size} 通のやり取りのうちの 1 通を表示しています。
      </span>
      <Button variant="link" size="xs" onClick={onShowThread}>
        会話の全体を表示
      </Button>
    </div>
  );
}

/** 会話の最新のメール (last) への、本文の下の返信欄。返信できないメールでは null。 */
function quickReplyFor(
  last: ThreadMessage,
  accounts: Account[],
  own: ReadonlySet<string>,
  handlers: {
    onSend: (text: string) => Promise<boolean>;
    onExpand: (text: string) => void;
  },
) {
  // 返信の宛先になる相手。自分が送ったメールへの返信は、元の宛先へ送る。
  const sender = last.from[0];
  const replyTo =
    sender && own.has(sender.address.toLowerCase())
      ? (last.to[0] ?? sender)
      : sender;
  // 返信に使うアカウント。受信専用のアカウントに届いたメールは、送信できるほかのアカウントから返す。
  // 送信できるアカウントが無ければ、返信欄は出さない (作成画面の「返信」で理由を知らせる)。
  const replyAccount = senderAccount(accounts, last.accountId);
  if (!replyTo || !replyAccount || last.draft) return null;
  return (
    <div className="shrink-0 px-4 pt-2 pb-4 sm:px-6">
      <QuickReply
        // 別のメールを開いたり、新しいメールが届いたりしたら、宛先が変わるので作り直す。
        key={last.id}
        recipient={addressLabel(replyTo)}
        from={
          replyAccount.id === last.accountId ||
          !accounts.some((item) => item.id === last.accountId)
            ? undefined
            : replyAccount.displayName
              ? `${replyAccount.displayName} <${replyAccount.email}>`
              : replyAccount.email
        }
        onSend={handlers.onSend}
        onExpand={handlers.onExpand}
      />
    </div>
  );
}

/**
 * メールを開いた直後の表示。控えてある会話があれば、それを表示する
 * (本文を開いておくメッセージの決め方は、取得した後と同じ: 未読のものと最新のもの)。
 */
function initialView(
  messageId: string,
  mailboxId: string | null,
  single: boolean,
): { state: State; expanded: ReadonlySet<string> } {
  const memo = peekThread(messageId, mailboxId);
  const thread = memo
    ? single
      ? memo.value.filter((message) => message.id === messageId)
      : memo.value
    : [];
  if (!memo || thread.length === 0) {
    return { state: { status: "loading" }, expanded: new Set() };
  }
  const last = thread.at(-1);
  return {
    state: { status: "ready", thread, size: memo.value.length },
    expanded: new Set(
      thread
        .filter((message) => !message.seen || message.id === last?.id)
        .map((message) => message.id),
    ),
  };
}

/** 会話の表示に使う値が同じか (同じなら、取得し直しても描き直さない)。 */
function sameThread(a: ThreadMessage[], b: ThreadMessage[]): boolean {
  return a.length === b.length && JSON.stringify(a) === JSON.stringify(b);
}

/** 本文の内容が同じか。 */
function sameDetail(a: MessageDetail, b: MessageDetail): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b);
}

function MessageSkeleton() {
  return (
    <div className="flex flex-col gap-4 p-4 sm:p-6" aria-busy="true">
      <output className="sr-only">メールを読み込み中</output>
      <Skeleton className="h-7 w-2/3" />
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}

/** メッセージ 1 通の本文を取得して表示する。 */
function LoadedMessage({
  id,
  refreshKey,
  inThread = false,
  details = false,
  meta,
  mailbox,
  junk = false,
  profile,
  onDetail,
}: {
  id: string;
  refreshKey: number;
  /** 件名の下に出す、メールのある場所。 */
  meta?: React.ReactNode;
  /** メールのあるフォルダ。折りたたんだ見出しのアイコンに使う。 */
  mailbox?: MailboxSummary;
  /** メールを迷惑メールとして扱うか (外部の画像とリンクの扱いを決めるのに使う)。 */
  junk?: JunkState;
  profile?: ProfileActions;
  /** 会話の中の 1 通として表示する (件名と宛先の見出しは会話側で出す)。 */
  inThread?: boolean;
  /** 会話の中の 1 通で、宛先や日時などの詳細の表を本文の上に出す。 */
  details?: boolean;
  onDetail: (message: MessageDetail) => void;
}) {
  // 控えてある本文があれば、最初からそれを表示する。
  const [message, setMessage] = useState<MessageDetail | null>(
    () => peekMessage(id)?.value ?? null,
  );
  const [shownId, setShownId] = useState(id);
  if (shownId !== id) {
    setShownId(id);
    setMessage(peekMessage(id)?.value ?? null);
  }
  const [failed, setFailed] = useState(false);
  const onDetailRef = useRef(onDetail);
  onDetailRef.current = onDetail;
  const fetchedRefreshKey = useRef(refreshKey);

  useEffect(() => {
    const controller = new AbortController();
    const refreshed = fetchedRefreshKey.current !== refreshKey;
    fetchedRefreshKey.current = refreshKey;
    let settled = false;
    const show = (loaded: MessageDetail) => {
      // 内容が同じなら置き換えない (本文の枠を描き直さない)。
      setMessage((current) =>
        current && sameDetail(current, loaded) ? current : loaded,
      );
      setFailed(false);
      onDetailRef.current(loaded);
    };
    const memo = peekMessage(id);
    if (memo) onDetailRef.current(memo.value);
    // 本文は後から変わらないので、取得済みの控えがあれば取り直さない (同期で変わったときを除く)。
    if (memo && !refreshed && (isFresh(memo) || memo.value.bodyFetchedAt)) {
      if (!isFresh(memo)) {
        // 既読やスターなどは変わることがあるので、表示した後で確かめる。
        void getMessage(id, controller.signal).then(show, () => {});
      }
      return () => controller.abort();
    }
    if (!memo && !refreshed) {
      void loadSavedMessage(id).then((saved) => {
        if (saved && !settled && !controller.signal.aborted) show(saved);
      });
    }
    getMessage(id, controller.signal)
      .then((loaded) => {
        settled = true;
        show(loaded);
      })
      .catch(() => {
        // 再取得の失敗では、表示中の本文を消さない。
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => controller.abort();
  }, [id, refreshKey]);

  if (message) {
    return (
      <MessageContent
        message={message}
        inThread={inThread}
        details={details}
        meta={meta}
        mailbox={mailbox}
        junk={junk}
        profile={profile}
      />
    );
  }
  if (failed) {
    return (
      <p role="alert" className="p-4 text-muted-foreground text-sm sm:p-6">
        メールを読み込めませんでした。
      </p>
    );
  }
  return <MessageSkeleton />;
}

/** 会話の中の 1 通。見出しを押すと本文を開閉する。 */
function ThreadItem({
  message,
  expanded,
  refreshKey,
  junk,
  profile,
  onToggle,
  onDetail,
}: {
  message: ThreadMessage;
  expanded: boolean;
  refreshKey: number;
  /** メールが迷惑メールのフォルダにある。 */
  junk: JunkState;
  profile: ProfileActions;
  onToggle: () => void;
  onDetail: (message: MessageDetail) => void;
}) {
  const preferences = usePreferences();
  const dateStyle = useDateStyle();
  // 詳細 (宛先、Cc、返信先、日時などの表) を出しているか。
  // 見出しを広げて使う設定なら、最初から出す。メールごとに切り替えられる。
  const [details, setDetails] = useState(
    preferences.messageHeader === "expanded",
  );
  const sender = message.from[0];
  const name = addressLabel(sender);
  const recipients = [...message.to, ...message.cc];
  const sentByMe = useSentByMe(message);
  return (
    <li className="border-b last:border-b-0">
      {/* 行を押すと本文を開閉する。詳細のボタンは、行のボタンの外に並べる。
          右クリック (長押し) で、このメールだけの操作 (ソースの表示) を出す。 */}
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div className="flex items-center transition-colors focus-within:bg-muted/40 hover:bg-muted/60" />
          }
        >
          <button
            type="button"
            aria-expanded={expanded}
            onClick={onToggle}
            className="flex min-w-0 flex-1 items-center gap-3 py-3 pr-2 pl-4 text-left outline-none focus-visible:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset sm:pl-6"
          >
            <SenderAvatar
              address={sender}
              check={message.senderCheck}
              enabled={preferences.senderIconInMessage}
              own={sentByMe}
              badge
              className="size-9 text-sm"
            />
            <span className="min-w-0 flex-1">
              <span
                className={cn(
                  "block truncate text-sm",
                  (expanded || !message.seen) && "font-medium",
                )}
              >
                {!message.seen && <span className="sr-only">未読 </span>}
                {name}
                {expanded && sender?.name && (
                  <span className="font-normal text-muted-foreground">
                    {" "}
                    &lt;{sender.address}&gt;
                  </span>
                )}
              </span>
              <span className="block truncate text-muted-foreground text-xs">
                {expanded
                  ? `${
                      recipients.length > 0
                        ? `宛先: ${recipients.map(addressLabel).join("、")} · `
                        : ""
                    }${formatFullDate(message.receivedAt, dateStyle)}`
                  : message.snippet}
              </span>
            </span>
            <SenderWarningMark
              check={message.senderCheck}
              // アイコン (人のアイコンのときも) の右下に同じ印を重ねているので、読み上げだけにする。
              srOnly
            />
            {message.flagged && (
              <StarIcon
                className="size-3.5 shrink-0 fill-amber-400 text-amber-500"
                aria-label="スター付き"
              />
            )}
            {!expanded && message.hasAttachments && (
              <PaperclipIcon
                className="size-3.5 shrink-0 text-muted-foreground"
                aria-label="添付ファイルあり"
              />
            )}
            {!expanded && (
              <ExactTime
                value={message.receivedAt}
                className="shrink-0 text-muted-foreground text-xs tabular-nums"
              >
                {formatListDate(message.receivedAt, new Date(), dateStyle)}
              </ExactTime>
            )}
          </button>
          {expanded && (
            <Hint label={details ? "詳細を隠す" : "詳細を表示"}>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-expanded={details}
                aria-label={details ? "詳細を隠す" : "詳細を表示"}
                onClick={() => setDetails((shown) => !shown)}
                className={cn(
                  "shrink-0 text-muted-foreground",
                  details && "bg-muted text-foreground",
                )}
              >
                <InfoIcon />
              </Button>
            </Hint>
          )}
          {/* 矢印を押しても開閉できる。キーボードと読み上げでは、行のボタンを使う。 */}
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={onToggle}
            className="flex shrink-0 self-stretch items-center pr-4 pl-2 outline-none sm:pr-6"
          >
            <ChevronDownIcon
              className={cn(
                "size-4 text-muted-foreground transition-transform",
                expanded && "rotate-180",
              )}
            />
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent className="w-56">
          <ContextMenuItem
            onClick={() =>
              openMessageSource({ id: message.id, subject: message.subject })
            }
          >
            <FileCodeIcon />
            ソースを表示
          </ContextMenuItem>
          {expanded && (
            <BodyFitMenuItem messageId={message.id} kind="context" />
          )}
        </ContextMenuContent>
      </ContextMenu>
      {expanded && (
        <LoadedMessage
          id={message.id}
          refreshKey={refreshKey}
          inThread
          details={details}
          junk={junk}
          profile={profile}
          onDetail={onDetail}
        />
      )}
    </li>
  );
}

/**
 * 返信、全員に返信、転送、既読、スター、アーカイブ、移動、迷惑メール、削除のボタン。
 * アイコンだけを並べ、名前とショートカットキーはカーソルを合わせたときに出す。
 */
function MessageToolbar({
  accountId,
  targetIds,
  starId,
  mailboxId,
  seen,
  flagged,
  moveRequest,
  onAction,
  onCompose,
  onFind,
  onSource,
  signatureSet,
  onSignature,
  fitMessageId,
}: {
  /**
   * 「本文を画面の幅に合わせる」を切り替えるメール。1 通だけの表示のとき。
   * 会話では各メールの見出しのメニュー (右クリック・長押し) で切り替える。
   */
  fitMessageId: string | null;
  /** このメールの中の検索を開く。 */
  onFind: () => void;
  /** メールのソースを開く。読み込み中は null。 */
  onSource: (() => void) | null;
  /** この会話に署名を決めてあるか。 */
  signatureSet: boolean;
  /** この会話の署名を決める画面を開く。会話のキーが分からなければ null (ボタンを出さない)。 */
  onSignature: (() => void) | null;
  accountId: string;
  /** 既読、アーカイブ、削除、移動の対象。 */
  targetIds: string[];
  /** スターを付けるメッセージ (外すときは対象のすべてから外す)。 */
  starId: string;
  /** 表示中のフォルダ。分からなければ null。 */
  mailboxId: string | null;
  seen: boolean;
  flagged: boolean;
  moveRequest: number;
  onAction: Props["onAction"];
  onCompose: (mode: ReplyMode) => void;
}) {
  const mailboxes = useMailboxes(accountId);
  const { archive, trash, inTrash, junk, notJunk, destinations } =
    actionTargets(mailboxes, mailboxId);
  // 移動先のメニュー。ショートカットキー (V) からも開く。
  const [moveOpen, setMoveOpen] = useState(false);
  const handledMoveRequest = useRef(moveRequest);
  useEffect(() => {
    if (moveRequest === handledMoveRequest.current) return;
    handledMoveRequest.current = moveRequest;
    setMoveOpen(true);
  }, [moveRequest]);
  const act = (input: MessageActionInput, options?: ActionOptions) =>
    onAction(targetIds, input, options);
  const sourceShortcut = sourceShortcutLabel();

  return (
    <TooltipProvider>
      <div
        role="toolbar"
        aria-label="メールの操作"
        // 検索欄が広がる余裕を測るとき、枠ではなく中身の右端で見る (components/search-field.tsx)。
        data-search-fill=""
        // タッチ操作ではボタンの押せる範囲 (after) がボタンの外へ 2px 広がる。その分の余白を
        // 持たせないと、はみ出しとして扱われてスクロールバーが出る。
        className="-m-0.5 flex min-w-0 flex-1 items-center gap-1 overflow-x-auto p-0.5 pointer-coarse:[scrollbar-width:none]"
      >
        {/* 狭い画面では、返信・転送・移動は「その他」にまとめる。 */}
        <ToolbarButton
          label="返信"
          shortcut={shortcutLabels.reply}
          onClick={() => onCompose("reply")}
          className="max-sm:hidden"
        >
          <ReplyIcon />
        </ToolbarButton>
        <ToolbarButton
          label="全員に返信"
          shortcut={shortcutLabels.replyAll}
          onClick={() => onCompose("replyAll")}
          className="max-sm:hidden"
        >
          <ReplyAllIcon />
        </ToolbarButton>
        <ToolbarButton
          label="転送"
          shortcut={shortcutLabels.forward}
          onClick={() => onCompose("forward")}
          className="max-sm:hidden"
        >
          <ForwardIcon />
        </ToolbarButton>
        {onSignature && (
          <ToolbarButton
            label={
              signatureSet ? "この会話の署名 (設定済み)" : "この会話の署名"
            }
            aria-pressed={signatureSet}
            onClick={onSignature}
            className="max-sm:hidden"
          >
            <SignatureIcon
              className={signatureSet ? "text-primary" : undefined}
            />
          </ToolbarButton>
        )}
        <ToolbarSeparator className="max-sm:hidden" />
        <span className="flex-1 sm:hidden" aria-hidden="true" />
        <ToolbarButton
          label={seen ? "未読にする" : "既読にする"}
          shortcut={seen ? shortcutLabels.markUnread : shortcutLabels.markRead}
          onClick={() => act({ action: "set_flags", seen: !seen })}
        >
          {seen ? <MailIcon /> : <MailOpenIcon />}
        </ToolbarButton>
        <ToolbarButton
          label={flagged ? "スターを外す" : "スターを付ける"}
          shortcut={shortcutLabels.toggleStar}
          aria-pressed={flagged}
          onClick={() =>
            flagged
              ? act({ action: "set_flags", flagged: false })
              : onAction([starId], { action: "set_flags", flagged: true })
          }
        >
          <StarIcon
            className={flagged ? "fill-amber-400 text-amber-500" : undefined}
          />
        </ToolbarButton>
        {archive && (
          <ToolbarButton
            label="アーカイブ"
            shortcut={shortcutLabels.archive}
            onClick={() => act({ action: "move", mailboxId: archive.id })}
          >
            <ArchiveIcon />
          </ToolbarButton>
        )}
        {destinations.length > 0 && (
          <DropdownMenu open={moveOpen} onOpenChange={setMoveOpen}>
            <ToolbarTooltip label="移動" shortcut={shortcutLabels.move}>
              <DropdownMenuTrigger
                render={
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="移動"
                    className="max-sm:hidden"
                  />
                }
              >
                <FolderInputIcon />
              </DropdownMenuTrigger>
            </ToolbarTooltip>
            <DropdownMenuContent align="start" className="w-56">
              {destinations.map((entry) => (
                <DropdownMenuItem
                  key={entry.mailbox.id}
                  onClick={() =>
                    act({ action: "move", mailboxId: entry.mailbox.id })
                  }
                >
                  <MoveTarget entry={entry} />
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <ToolbarTooltip label="その他の操作">
            <DropdownMenuTrigger
              render={
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="その他の操作"
                  // 迷惑メールと削除の後ろ (右端) に置く。
                  className="order-last"
                />
              }
            >
              <MoreHorizontalIcon />
            </DropdownMenuTrigger>
          </ToolbarTooltip>
          <DropdownMenuContent align="end" className="w-56">
            {/* ツールバーに並べているもの (広い画面) は、スマホ幅でだけ出す。 */}
            <DropdownMenuItem
              onClick={() => onCompose("reply")}
              className="sm:hidden"
            >
              <ReplyIcon />
              返信
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => onCompose("replyAll")}
              className="sm:hidden"
            >
              <ReplyAllIcon />
              全員に返信
            </DropdownMenuItem>
            <DropdownMenuItem
              onClick={() => onCompose("forward")}
              className="sm:hidden"
            >
              <ForwardIcon />
              転送
            </DropdownMenuItem>
            <DropdownMenuItem onClick={onFind}>
              <TextSearchIcon />
              このメールの中を検索
            </DropdownMenuItem>
            {onSignature && (
              <DropdownMenuItem onClick={onSignature} className="sm:hidden">
                <SignatureIcon />
                {signatureSet ? "この会話の署名を変更" : "この会話の署名を設定"}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={!onSource} onClick={() => onSource?.()}>
              <FileCodeIcon />
              ソースを表示
              {sourceShortcut && (
                <DropdownMenuShortcut>{sourceShortcut}</DropdownMenuShortcut>
              )}
            </DropdownMenuItem>
            {fitMessageId && (
              <BodyFitMenuItem messageId={fitMessageId} kind="dropdown" />
            )}
            {destinations.length > 0 && (
              <>
                <DropdownMenuSeparator className="sm:hidden" />
                <DropdownMenuGroup className="sm:hidden">
                  <DropdownMenuLabel>移動</DropdownMenuLabel>
                  {destinations.map((entry) => (
                    <DropdownMenuItem
                      key={entry.mailbox.id}
                      onClick={() =>
                        act({ action: "move", mailboxId: entry.mailbox.id })
                      }
                    >
                      <MoveTarget entry={entry} />
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {/* 迷惑メールと削除は、押し間違えにくいよう最後にまとめる。 */}
        {(junk || notJunk || trash || inTrash) && <ToolbarSeparator />}
        {junk && (
          <ToolbarButton
            label="迷惑メールにする"
            shortcut={shortcutLabels.junk}
            onClick={() => act({ action: "move", mailboxId: junk.id })}
          >
            <OctagonAlertIcon />
          </ToolbarButton>
        )}
        {notJunk && (
          <ToolbarButton
            label="迷惑メールから戻す"
            shortcut={shortcutLabels.junk}
            onClick={() => act({ action: "move", mailboxId: notJunk.id })}
          >
            <MailCheckIcon />
          </ToolbarButton>
        )}
        {(trash || inTrash) && (
          <ToolbarButton
            label={inTrash ? "完全に削除" : "削除"}
            shortcut={shortcutLabels.delete}
            onClick={(event) =>
              act(
                inTrash || !trash
                  ? { action: "delete" }
                  : { action: "move", mailboxId: trash.id },
                // 完全な削除は、Shift を押しながらなら確認を出さない。
                { skipConfirm: skipsDeleteConfirm(event) },
              )
            }
          >
            <Trash2Icon />
          </ToolbarButton>
        )}
      </div>
    </TooltipProvider>
  );
}

/** 本文に埋め込む画像 1 枚の上限。これより大きいものは埋め込まない。 */
/** ピンチで範囲の外まで広げ (縮め) て離したとき、端の倍率へ戻す時間。 */
const PINCH_SETTLE_MS = 220;

const MAX_EMBEDDED_IMAGE_BYTES = 10 * 1024 * 1024;

function toDataUrl(blob: Blob, type: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(new Blob([blob], { type }));
  });
}

/**
 * 本文に埋め込まれた画像 (cid: で参照される添付ファイル) を取得する。
 * 本文の iframe はこのアプリとは別の扱い (sandbox) で、API を呼べないので、
 * こちらで取得して data: の URL にしてから本文に差し込む。
 * 戻り値は Content-ID から URL への対応。取得できた分から順に増える。
 */
function useEmbeddedImages(
  messageId: string,
  embedded: Attachment[],
): ReadonlyMap<string, string> {
  const [state, setState] = useState<{
    key: string;
    urls: ReadonlyMap<string, string>;
  }>({ key: "", urls: new Map() });
  // 同期で同じメールを取得し直しても、画像は取得し直さない。
  const key = `${messageId}:${embedded.map((file) => file.id).join(",")}`;
  const embeddedRef = useRef(embedded);
  embeddedRef.current = embedded;

  useEffect(() => {
    const controller = new AbortController();
    for (const file of embeddedRef.current) {
      if (file.contentId === null || file.size > MAX_EMBEDDED_IMAGE_BYTES) {
        continue;
      }
      const contentId = normalizeContentId(file.contentId);
      fetchAttachment(messageId, file.id, controller.signal)
        .then((blob) => toDataUrl(blob, file.contentType.toLowerCase()))
        .then((url) => {
          if (controller.signal.aborted) return;
          setState((current) => ({
            key,
            urls: new Map(current.key === key ? current.urls : []).set(
              contentId,
              url,
            ),
          }));
        })
        // 取得できなかった画像は、表示されないままにする。
        .catch(() => {});
    }
    return () => controller.abort();
  }, [messageId, key]);

  return state.key === key ? state.urls : EMPTY_URLS;
}

const EMPTY_URLS: ReadonlyMap<string, string> = new Map();

/**
 * このメールで、横に長い本文を枠の幅に合わせて縮めるか。メールごとに選んだ値が無ければ設定に従う。
 * 選んだ値は端末に覚える (lib/body-fit.ts)。
 */
function useBodyAutoFit(id: string): [boolean, (value: boolean) => void] {
  const preferences = usePreferences();
  const override = useBodyFitOverride(id);
  return [
    override ?? preferences.bodyAutoFit,
    (value) => setBodyFitOverride(id, value, preferences.bodyAutoFit),
  ];
}

/** メールの操作のメニューに出す「本文を画面の幅に合わせる」。 */
function BodyFitMenuItem({
  messageId,
  kind,
}: {
  messageId: string;
  kind: "dropdown" | "context";
}) {
  const [autoFit, setAutoFit] = useBodyAutoFit(messageId);
  const Item =
    kind === "context" ? ContextMenuCheckboxItem : DropdownMenuCheckboxItem;
  return (
    <Item checked={autoFit} onCheckedChange={(checked) => setAutoFit(checked)}>
      <FoldHorizontalIcon />
      本文を画面の幅に合わせる
    </Item>
  );
}

/**
 * 本文用の iframe。中身の高さに合わせて伸ばし、スクロールは外側 (メール表示や会話全体) で行う。
 * fill を付けると、本文が短くても残りの高さいっぱいまで広げる (1 通だけの表示用)。
 * 高さを測るために allow-same-origin を付けるが、allow-scripts は付けないので、
 * 本文の中のスクリプトは動かず、このアプリのデータにも触れない。
 */
function BodyFrame({
  srcDoc,
  fill,
  embeddedUrls,
  linksDisabled = false,
  autoFit = true,
}: {
  srcDoc: string;
  fill: boolean;
  /** 横に長い本文を、枠の幅に収まるよう縮める (設定とメールごとの切り替え)。 */
  autoFit?: boolean;
  /** リンクを無効にした本文 (迷惑メール)。右クリックで、選んだ URL の文字も開かないようにする。 */
  linksDisabled?: boolean;
  /** 本文に埋め込む画像 (cid:) の URL。後から届いた分は、読み込み直さずに差し込む。 */
  embeddedUrls: ReadonlyMap<string, string>;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  /** 本文を拡大したときに、横にスクロールする枠。拡大した分は、この枠の中に収める。 */
  const wrap = useRef<HTMLDivElement>(null);
  const observer = useRef<ResizeObserver | null>(null);
  const [height, setHeight] = useState(120);
  // 本文の上でのスワイプ (前後のメールへ移るなど) を、iframe の中でも受け取る。
  const bindSwipe = useContext(SwipeSurfaceContext);
  const unbindSwipe = useRef<(() => void) | null>(null);
  /** 大きさを合わせ終えた文書と、その文書の大きさを合わせ直す処理。 */
  const measured = useRef<Document | null>(null);
  /** リンクのクリックを受け取るようにした文書 (読み込み直すと別の文書になる)。 */
  const linked = useRef<Document | null>(null);
  /** 無効にしたリンクのクリックを受け取るようにした文書。 */
  const disabledLinked = useRef<Document | null>(null);
  const refit = useRef<(() => void) | null>(null);
  const urls = useRef(embeddedUrls);
  urls.current = embeddedUrls;
  const fitting = useRef(autoFit);
  fitting.current = autoFit;
  /**
   * 指やトラックパッドのピンチで拡大した倍率 (1 が等倍)。本文の枠 (iframe) を CSS の transform で
   * 拡大する。transform はレイアウトを計算し直さずに描けるので、指の動きになめらかに付いていく。
   * 画面全体ではなく、本文だけを拡大する (ブラウザー標準のピンチは画面全体を拡大してしまう)。
   */
  const scale = useRef(1);
  /** 文書に付けた、指で拡大縮小する処理を外す。 */
  const unbindPinch = useRef<(() => void) | null>(null);
  /**
   * 2 本指でピンチしている途中の状態。途中は、本文の枠を transform で拡大してずらして描くだけにし、
   * 高さやスクロール位置 (レイアウトを計算し直す) は指を離したときにまとめて変える。
   * 毎回レイアウトし直すと、スマホでは指の動きに付いていけず、カクカクする。
   */
  const pinch = useRef<{
    /** 始めたときの倍率。 */
    from: number;
    /** 指で押さえた中身の位置 (拡大していないときの、枠の左上から)。 */
    pointX: number;
    pointY: number;
    /** ずらす前の枠の左上 (画面の座標)。 */
    originX: number;
    originY: number;
    /** 本文の文書の表示領域の、枠の左上からの位置 (拡大していないとき)。 */
    insetX: number;
    insetY: number;
    /** 始めたときのスクロール位置と、縦にスクロールしている外側の枠。 */
    scrollLeft: number;
    scrollTop: number;
    maxTop: number;
    parent: Element | null;
    /** 枠の幅と、拡大していないときの高さ。 */
    width: number;
    base: number;
    /** いま描いている倍率とずらした量。 */
    scale: number;
    x: number;
    y: number;
    /** 始めたときの指の間の距離 (画面の上の長さ)。 */
    distance: number;
    /** 最後の指の間の位置 (画面の座標)。 */
    fingerX: number;
    fingerY: number;
    /** 指を離したあと、範囲の端へ戻している動き。 */
    settle: number;
  } | null>(null);
  /** 倍率を枠に反映する。拡大した分の高さは、外側の枠で確保する (外側の縦のスクロールで見る)。 */
  const applyScale = () => {
    const element = frame.current;
    const outer = wrap.current;
    // ピンチの途中は、指を離したときにまとめて反映する。
    if (!element || !outer || pinch.current) return;
    const value = scale.current;
    if (Math.abs(value - 1) < 0.001) {
      element.style.transform = "";
      element.style.transformOrigin = "";
      outer.style.minHeight = "";
      return;
    }
    const base =
      Number.parseFloat(element.style.height) || element.offsetHeight;
    element.style.transformOrigin = "0 0";
    element.style.transform = `scale(${value})`;
    outer.style.minHeight = `${base * value}px`;
  };
  /**
   * 倍率を変える。x / y は指の間の位置 (本文の文書の表示領域の左上から)。
   * そこにあった中身が同じ場所に残るよう、横は拡大用の枠、縦は外側の枠のスクロールを合わせる。
   */
  const scaleTo = (next: number, x: number, y: number) => {
    const element = frame.current;
    const outer = wrap.current;
    const from = scale.current;
    if (!element || !outer || Math.abs(next - from) < 0.001) return;
    const style = getComputedStyle(element);
    const pointX =
      element.clientLeft + (Number.parseFloat(style.paddingLeft) || 0) + x;
    const pointY =
      element.clientTop + (Number.parseFloat(style.paddingTop) || 0) + y;
    const scrollLeft = outer.scrollLeft;
    const parent = scrollParentOf(outer);
    const scrollTop = parent?.scrollTop ?? 0;
    scale.current = next;
    applyScale();
    outer.scrollLeft = keepPoint(scrollLeft, pointX, from, next);
    if (parent) parent.scrollTop = keepPoint(scrollTop, pointY, from, next);
  };
  const resetScale = () => {
    cancelPinch();
    scale.current = 1;
    applyScale();
    if (wrap.current) wrap.current.scrollLeft = 0;
  };
  /** 倍率 value で、指の間の位置に合わせて本文をずらす量を決める (スクロールで再現できる範囲に収める)。 */
  const pinchPlace = (
    state: NonNullable<typeof pinch.current>,
    value: number,
    fingerX: number,
    fingerY: number,
  ) => {
    const spare = state.width * value - state.width;
    const x = pinchOffset({
      point: state.pointX,
      finger: fingerX,
      origin: state.originX,
      scale: value,
      min: Math.min(0, -spare),
      max: Math.max(0, -spare),
    });
    // 縦は外側の枠のスクロールで再現する。拡大した分だけ、スクロールできる量も増える。
    const maxTop = Math.max(
      0,
      state.maxTop + state.base * (value - state.from),
    );
    const y = pinchOffset({
      point: state.pointY,
      finger: fingerY,
      origin: state.originY,
      scale: value,
      min: state.scrollTop - maxTop,
      max: state.scrollTop,
    });
    return { x, y };
  };
  const drawPinch = (state: NonNullable<typeof pinch.current>) => {
    const element = frame.current;
    if (!element) return;
    element.style.transform = `translate(${state.x}px, ${state.y}px) scale(${state.scale})`;
  };
  /** ピンチの途中の見た目を、倍率と (横・縦の) スクロール位置に置き換える。見た目は変えない。 */
  const commitPinch = () => {
    const state = pinch.current;
    const element = frame.current;
    const outer = wrap.current;
    if (!state) return;
    if (state.settle) cancelAnimationFrame(state.settle);
    pinch.current = null;
    if (!element || !outer) return;
    element.style.willChange = "";
    outer.style.overflowX = "";
    outer.style.overflowY = "";
    scale.current = Math.abs(state.scale - 1) < 0.001 ? 1 : state.scale;
    applyScale();
    outer.scrollLeft = Math.max(0, -state.x);
    if (state.parent) state.parent.scrollTop = state.scrollTop - state.y;
  };
  /** 本文が変わったときなど、ピンチの途中の見た目を捨てる。 */
  const cancelPinch = () => {
    const state = pinch.current;
    if (!state) return;
    if (state.settle) cancelAnimationFrame(state.settle);
    pinch.current = null;
    if (frame.current) frame.current.style.willChange = "";
    if (wrap.current) {
      wrap.current.style.overflowX = "";
      wrap.current.style.overflowY = "";
    }
  };
  /**
   * 2 本指のピンチを始める。distance は指の間の距離、x / y は指の間の位置
   * (本文の文書の座標。表示領域の左上から)。
   */
  const beginPinch = (distance: number, x: number, y: number) => {
    commitPinch();
    const element = frame.current;
    const outer = wrap.current;
    if (!element || !outer) return;
    const from = scale.current;
    const style = getComputedStyle(element);
    const insetX =
      element.clientLeft + (Number.parseFloat(style.paddingLeft) || 0);
    const insetY =
      element.clientTop + (Number.parseFloat(style.paddingTop) || 0);
    const parent = scrollParentOf(outer);
    const scrollLeft = outer.scrollLeft;
    const scrollTop = parent?.scrollTop ?? 0;
    const maxTop = parent ? parent.scrollHeight - parent.clientHeight : 0;
    const base =
      Number.parseFloat(element.style.height) || element.offsetHeight;
    // 途中は横のスクロールをやめ、拡大した本文を枠の外 (上下) にも描く (指を離すと戻す)。
    // ずらす量に、いまの横のスクロール位置を含めるので、見た目は変わらない。
    outer.style.overflowX = "clip";
    outer.style.overflowY = "visible";
    element.style.willChange = "transform";
    element.style.transformOrigin = "0 0";
    element.style.transform = `scale(${from})`;
    const rect = element.getBoundingClientRect();
    const state = {
      from,
      pointX: insetX + x,
      pointY: insetY + y,
      originX: rect.left,
      originY: rect.top,
      insetX,
      insetY,
      scrollLeft,
      scrollTop,
      maxTop,
      parent,
      width: element.offsetWidth,
      base,
      scale: from,
      x: -scrollLeft,
      y: 0,
      distance: distance * from,
      fingerX: rect.left - scrollLeft + (insetX + x) * from,
      fingerY: rect.top + (insetY + y) * from,
      settle: 0,
    };
    pinch.current = state;
    drawPinch(state);
  };
  /**
   * ピンチの途中 (値は beginPinch と同じ)。本文の文書の座標は、いま描いている倍率で縮んで
   * 見えるので、画面の上の長さに直してから使う (直さないと、倍率が指の動きに付いてこない)。
   */
  const movePinch = (distance: number, x: number, y: number) => {
    const state = pinch.current;
    if (!state || state.settle || state.distance < 1) return;
    const ratio = (distance * state.scale) / state.distance;
    state.fingerX = state.originX + state.x + (state.insetX + x) * state.scale;
    state.fingerY = state.originY + state.y + (state.insetY + y) * state.scale;
    state.scale = rubberPinchScale(state.from * ratio);
    const place = pinchPlace(state, state.scale, state.fingerX, state.fingerY);
    state.x = place.x;
    state.y = place.y;
    drawPinch(state);
  };
  /** 指を離した。範囲の外まで広げ (縮め) ていたら、端の倍率へなめらかに戻してから反映する。 */
  const endPinch = () => {
    const state = pinch.current;
    if (!state) return;
    const target = clampPinchScale(state.scale);
    if (Math.abs(target - state.scale) < 0.001) {
      commitPinch();
      return;
    }
    const from = { scale: state.scale, x: state.x, y: state.y };
    const to = {
      scale: target,
      ...pinchPlace(state, target, state.fingerX, state.fingerY),
    };
    const started = performance.now();
    const step = (now: number) => {
      if (pinch.current !== state) return;
      const t = Math.min(1, (now - started) / PINCH_SETTLE_MS);
      // 速く動き出して、ゆっくり止まる。
      const eased = 1 - (1 - t) ** 3;
      state.scale = from.scale + (to.scale - from.scale) * eased;
      state.x = from.x + (to.x - from.x) * eased;
      state.y = from.y + (to.y - from.y) * eased;
      drawPinch(state);
      if (t < 1) {
        state.settle = requestAnimationFrame(step);
        return;
      }
      state.settle = 0;
      commitPinch();
    };
    state.settle = requestAnimationFrame(step);
  };
  useEffect(
    () => () => {
      observer.current?.disconnect();
      unbindSwipe.current?.();
      unbindPinch.current?.();
      // 指を離したあとの戻る動きの途中なら止める。
      const settle = pinch.current?.settle;
      if (settle) cancelAnimationFrame(settle);
    },
    [],
  );
  // 幅に合わせるかを切り替えたら、倍率を決め直し、指で拡大した分も戻す。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 切り替えたときだけ行う
  useEffect(() => {
    resetScale();
    refit.current?.();
  }, [autoFit]);

  const measure = (doc: Document) => {
    const element = frame.current;
    const view = doc.defaultView;
    const body = doc.body;
    if (!element || !view || !body) return;
    measured.current = doc;
    // 高さの指定は buildSrcDoc のスタイルで外しているが、メール側の style 属性に !important で
    // 書かれていると、そちらが勝つ。属性のほうも外しておく。
    for (const target of [doc.documentElement, body]) {
      if (target.style.getPropertyPriority("height") === "important") {
        target.style.removeProperty("height");
      }
    }
    patchCidReferences(doc, urls.current);
    unbindSwipe.current?.();
    unbindSwipe.current = bindSwipe?.(doc) ?? null;
    const root = doc.documentElement;
    /**
     * body の外にはみ出した中身 (html 側の余白、位置を固定した要素など) を収めるのに必要だった高さ。
     * これを足さないと、枠の中にもスクロールが要り、外側のバーと二重になる。
     * 枠を広げるとはみ出しは測れなくなるので、幅が変わるまで覚えておく。
     */
    let floor = 0;
    /**
     * 枠を伸ばしても同じだけ足りない状態が続いた回数と、その足りなかった高さ。
     * 枠の高さに連動して伸び続ける本文 (100vh を使った指定など) を見分けるために数える。
     */
    let chased = 0;
    let lastShort = 0;
    let width = view.innerWidth;
    /**
     * 枠より横に長い本文 (幅を固定したメールなど) は、枠の幅に収まるよう全体を縮める
     * (設定かメールごとにオフにできる)。縮めすぎると読めないので MIN_FIT_ZOOM までにとどめ、
     * 残りは横にスクロールする。2 本指やトラックパッドのピンチでの拡大縮小は、ブラウザー / OS の
     * 標準の拡大 (画面全体を拡大する) に任せる (自前で受け取ると、なめらかに動かず、
     * WebView によってはトラックパッドのピンチが届かない)。
     * 縮める前の幅を測り直すのは、幅が変わったとき、中身の幅が変わったとき、
     * 画像を読み込んだときだけにする (測るたびに大きさが変わり、大きさの監視が回り続けるのを避ける)。
     */
    /** 最後に倍率を決めた直後の、中身の幅。変わっていたら倍率を決め直す。 */
    let fitted = 0;
    const fit = () => {
      const before = root.style.zoom;
      root.style.zoom = "";
      const natural = root.scrollWidth;
      const available = root.clientWidth;
      // はみ出した幅には右側の余白 (body の margin) が含まれないので、縮めるときは足して測る。
      // 足さないと、縮めた本文の右端が枠の端に貼り付く。
      const gutter = Number.parseFloat(view.getComputedStyle(body).marginRight);
      const wanted =
        natural > available + 1
          ? natural + (Number.isFinite(gutter) ? gutter : 0)
          : natural;
      const next = zoomStyle(
        bodyZoom({ natural: wanted, available, fit: fitting.current }),
      );
      root.style.zoom = next;
      fitted = root.scrollWidth;
      if (next !== before) {
        floor = 0;
        chased = 0;
        lastShort = 0;
      }
    };
    const update = () => {
      if (view.innerWidth !== width) {
        width = view.innerWidth;
        floor = 0;
        chased = 0;
        lastShort = 0;
        root.style.overflowY = "";
        fit();
      } else if (root.scrollWidth !== fitted) {
        fit();
      }
      if (chased >= 3) return;
      const margin = Number.parseFloat(
        view.getComputedStyle(body).marginBottom,
      );
      // 本文 (body) の下端。幅が変わって本文が短くなったときに、縮められるようにここを基準にする。
      const bottom = Math.ceil(
        body.getBoundingClientRect().bottom +
          view.scrollY +
          (Number.isFinite(margin) ? margin : 0),
      );
      if (root.scrollHeight > root.clientHeight) floor = root.scrollHeight;
      const content = Math.max(bottom, floor);
      const short = content - root.clientHeight;
      chased = short > 0 && Math.abs(short - lastShort) < 1 ? chased + 1 : 0;
      lastShort = short;
      if (chased >= 3) {
        // 追いかけるのをやめて、枠の中でスクロールできるようにする。
        root.style.overflowY = "auto";
        return;
      }
      // 横に長い本文では、横のスクロールバーの分だけ見える高さが減る。
      const next = content + (view.innerHeight - root.clientHeight);
      // 描画の前に高さを合わせる (state の反映を待つと、古い高さのまま 1 回描かれる)。
      if (Math.abs(Number.parseFloat(element.style.height) - next) >= 1) {
        element.style.height = `${next}px`;
      }
      setHeight((current) => (Math.abs(current - next) < 1 ? current : next));
      // 拡大しているときは、拡大した分の高さも合わせ直す。
      applyScale();
    };
    refit.current = () => {
      fit();
      update();
    };
    fit();
    update();
    element.style.visibility = "";
    // 画像の読み込みや幅の変化で高さが変わったら、合わせ直す。
    observer.current?.disconnect();
    observer.current = new ResizeObserver(update);
    observer.current.observe(body);
    observer.current.observe(doc.documentElement);
    unbindPinch.current?.();
    unbindPinch.current = bindPinch(doc, {
      scale: () => scale.current,
      scaleTo: (next, x, y) => {
        // 2 本指で動かしている途中のホイールは、受け付けない。
        if (!pinch.current) scaleToLatest.current(next, x, y);
      },
      begin: (distance, x, y) => pinchLatest.current.begin(distance, x, y),
      move: (distance, x, y) => pinchLatest.current.move(distance, x, y),
      end: () => pinchLatest.current.end(),
    });
    // body の大きさが変わらない (高さを固定している) 本文でも、画像を読み込んだら測り直す。
    doc.addEventListener(
      "load",
      () => {
        fit();
        update();
      },
      true,
    );
  };
  const measureLatest = useRef(measure);
  measureLatest.current = measure;
  const scaleToLatest = useRef(scaleTo);
  scaleToLatest.current = scaleTo;
  const pinchLatest = useRef({
    begin: beginPinch,
    move: movePinch,
    end: endPinch,
  });
  pinchLatest.current = { begin: beginPinch, move: movePinch, end: endPinch };

  /**
   * 本文は、倍率と高さを決め終えるまで見せない。
   * 読み込みの完了 (load) は画像を待つので、そこで初めて縮めると、
   * 元の大きさで一度表示されてから縮んで見える。文書を読み終えた時点で、描画の前に決める。
   */
  // biome-ignore lint/correctness/useExhaustiveDependencies: 本文が変わるたびに、新しい文書を待ち直す。
  useLayoutEffect(() => {
    const element = frame.current;
    if (!element) return;
    element.style.visibility = "hidden";
    // 新しい本文は等倍で見せる。
    resetScale();
    let request = 0;
    const tick = () => {
      const doc = element.contentDocument;
      // 文書のプロパティを置き換える要素を、プロパティを読む前に外す (lib/body-document.ts)。
      if (doc) hardenBodyDocument(doc);
      if (
        doc &&
        doc !== measured.current &&
        doc.URL === "about:srcdoc" &&
        doc.body &&
        doc.readyState !== "loading"
      ) {
        measureLatest.current(doc);
        return;
      }
      request = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(request);
  }, [srcDoc]);

  // 後から取得できた埋め込み画像は、表示中の文書に差し込む (読み込み直すと、本文が一度消える)。
  useEffect(() => {
    const doc = measured.current;
    if (doc && patchCidReferences(doc, embeddedUrls)) refit.current?.();
  }, [embeddedUrls]);

  const onLoad = () => {
    const element = frame.current;
    const doc = element?.contentDocument;
    if (!element || !doc) return;
    hardenBodyDocument(doc);
    doc.documentElement.toggleAttribute(LINKS_OFF_ATTRIBUTE, linksDisabled);
    // 無効にしたリンク (迷惑メール) を押したら、開かずに URL を知らせる。
    if (disabledLinked.current !== doc) {
      disabledLinked.current = doc;
      doc.addEventListener("click", (event) => {
        const url = disabledLinkOf(event.target);
        if (url) {
          event.preventDefault();
          showDisabledLink(url);
          return;
        }
        // 無効にする処理をすり抜けたリンクが残っていても、迷惑メールでは開かない。
        if (
          doc.documentElement.hasAttribute(LINKS_OFF_ATTRIBUTE) &&
          isInsideLink(event.target)
        ) {
          event.preventDefault();
        }
      });
    }
    // アプリの中では、本文のリンクを既定のブラウザーで開く (枠の中からは新しいウィンドウを開けない)。
    if (handlesExternalLinks() && linked.current !== doc) {
      linked.current = doc;
      interceptExternalLinks(doc);
      // デスクトップ版では、本文の中の右クリックでも WebView の標準のメニューを出さない。
      if (isDesktopApp()) {
        attachTextMenu(
          doc,
          (node) => externalLinkOf(node, window.location.origin),
          element,
          (href) => externalUrl(href, window.location.origin),
        );
      }
    }
    if (doc === measured.current) refit.current?.();
    else measure(doc);
    element.style.visibility = "";
  };

  return (
    // 拡大した本文は、この枠の中で横にスクロールする (縦は外側の枠でスクロールする)。
    <div
      ref={wrap}
      className={cn(
        "flex w-full shrink-0 flex-col overflow-x-auto overflow-y-hidden",
        fill && "grow",
      )}
    >
      <iframe
        ref={frame}
        title="メール本文"
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={srcDoc}
        referrerPolicy="no-referrer"
        onLoad={onLoad}
        style={{ height }}
        className={cn(
          "w-full shrink-0 border-0 bg-white",
          // 会話の中では、本文の余白 (16px) と合わせて、見出しや文字だけの本文と左端を揃える。
          fill ? "grow" : "sm:px-2",
        )}
      />
    </div>
  );
}

function MessageContent({
  message,
  inThread = false,
  details = false,
  meta,
  mailbox,
  junk = false,
  profile,
}: {
  message: MessageDetail;
  /** 会話の中の 1 通で、詳細の表を本文の上に出す。 */
  details?: boolean;
  meta?: React.ReactNode;
  mailbox?: MailboxSummary;
  /** メールを迷惑メールとして扱うか。 */
  junk?: JunkState;
  /** 差出人や宛先のプロフィールカードから始める操作。 */
  profile?: ProfileActions;
  /** 会話の中の 1 通として表示する (件名と差出人は会話側の見出しに出ている)。 */
  inThread?: boolean;
}) {
  /** 利用者が外部の画像の段階を上げたメールと、その段階。別のメールを開くと元に戻る。 */
  const [raised, setRaised] = useState<{
    id: string;
    level: ImageLevel;
  } | null>(null);
  /** 迷惑メールで、利用者がリンクを有効にしたメールの ID。別のメールを開くと元に戻る。 */
  const [linksEnabledFor, setLinksEnabledFor] = useState<string | null>(null);
  /** 「今後も画像を表示しますか?」を聞いているメールの ID。 */
  const [askingFor, setAskingFor] = useState<string | null>(null);
  const preferences = usePreferences();
  const [autoFit] = useBodyAutoFit(message.id);
  const dateStyle = useDateStyle();
  const ownAddresses = useContext(OwnAddressesContext);
  const ownMailboxes = useContext(OwnMailboxesContext);
  // 自分が送ったメール (送信済みか下書きのフォルダで開いたもの)。
  const sentByMe = mailbox !== undefined && ownMailboxes.has(mailbox.id);
  const imageSenders = useImageSenders();
  const senderAddress = message.from[0]?.address ?? null;
  const imageInput = {
    mode: preferences.remoteImages,
    junk: !!junk,
    senderAllowed: imageSenderMatches(imageSenders, senderAddress),
    senderWarned: (message.senderCheck?.warnings.length ?? 0) > 0,
  };
  const startLevel = initialImageLevel(imageInput);
  const imageLevel =
    raised?.id === message.id
      ? higherImageLevel(startLevel, raised.level)
      : startLevel;
  const showImages = imageLevel !== "none";
  // 返信・転送で見た目のまま引用するとき、作成画面で画像を読み込むかに使う。
  useEffect(() => {
    rememberImageLevel(message.id, imageLevel);
  }, [message.id, imageLevel]);
  const blockedImages = message.imageCheck?.blocked;
  // 追跡用の画像を外す。埋め込み画像 (cid:) の差し替えより前に、元の本文に対して行う
  // (結果が埋め込み画像の届き具合に左右されず、届くたびに読み直さずに済む)。
  // cid: の参照は残すので、この後の replaceCidReferences と BodyFrame の差し込みはそのまま働く。
  const tracking = useMemo(
    () =>
      // 表示していない間 (none) も数えて、帯で「追跡用の画像が N 個ある」と知らせる。
      message.bodyHtml && imageLevel !== "all"
        ? filterTrackingImages(message.bodyHtml, blockedImages ?? [])
        : null,
    [message.bodyHtml, imageLevel, blockedImages],
  );
  const shownHtml =
    imageLevel === "filtered" && tracking ? tracking.html : message.bodyHtml;
  const frameStyle = bodyStyle(preferences);
  // Android アプリでは、本文に使う端末のフォントのファイルを、本文の枠の中でも読み込む。
  const faceCss = useFontFaceCss(
    [
      preferences.bodyCustomFont,
      preferences.sansFont,
      preferences.serifFont,
      preferences.monoFont,
    ].filter(Boolean),
  );
  const frameCss = faceCss + bodyExtraCss(preferences);
  const fontSrc = faceCss ? window.location.origin : "";
  // 本文に使うフォントが端末に無ければ、Web フォントを本文の枠の中でも読み込む。
  const webFonts = useWebFontStylesheets(
    [
      preferences.bodyCustomFont,
      preferences.sansFont,
      preferences.serifFont,
      preferences.monoFont,
    ].filter(Boolean),
  );
  const { embedded, listed } = useMemo(
    () => splitAttachments(message.bodyHtml, message.attachments),
    [message.bodyHtml, message.attachments],
  );
  const embeddedUrls = useEmbeddedImages(message.id, embedded);
  // 招待のカードを出せたときは、招待の本体 (名前の無い text/calendar) を添付の一覧から外す。
  const { invite, reload: reloadInvite } = useMessageInvite(message);
  // 埋め込み画像が届くたびに本文を読み込み直すと、そのたびに本文が消えて大きさも決め直しになる。
  // 組み立てた時点で届いている分だけを入れ、後から届いた分は BodyFrame が差し込む。
  const embeddedUrlsRef = useRef(embeddedUrls);
  embeddedUrlsRef.current = embeddedUrls;
  // 迷惑メールのリンクは、本文を組み立てる最後に無効にする (本文に手を加えた後のリンクも含めるため)。
  const linksDisabled = !!junk && linksEnabledFor !== message.id;
  const junkReason =
    junk === "trash"
      ? "迷惑メールのフォルダから移したメールのため"
      : "迷惑メールのフォルダにあるため";
  // テキストの本文で、リンクにできる URL やメールアドレスがあるか (無効にしたことを帯で知らせる)。
  const textHasLinks = useMemo(
    () =>
      linksDisabled &&
      message.bodyText !== null &&
      findLinks(message.bodyText).some((part) => part.kind === "link"),
    [linksDisabled, message.bodyText],
  );
  const { srcDoc, disabledLinks } = useMemo(() => {
    if (!shownHtml) return { srcDoc: null, disabledLinks: 0 };
    let html = replaceCidReferences(
      // <a> になっていない URL やメールアドレスをリンクにする。
      // リンクを無効にするときは、文字のままで押せないので手を加えない。
      linksDisabled ? shownHtml : linkifyHtml(shownHtml, serializeForBody),
      embeddedUrlsRef.current,
    );
    let disabled = 0;
    if (linksDisabled) {
      const result = disableLinks(html);
      html = result.html;
      disabled = result.disabled;
    }
    return {
      srcDoc: buildSrcDoc(
        html,
        showImages,
        frameStyle,
        linksDisabled ? frameCss + DISABLED_LINK_STYLE : frameCss,
        fontSrc,
        webFonts,
      ),
      disabledLinks: disabled,
    };
  }, [
    shownHtml,
    showImages,
    frameStyle,
    frameCss,
    fontSrc,
    webFonts,
    linksDisabled,
  ]);
  const remoteImages =
    message.bodyHtml !== null && hasRemoteImages(message.bodyHtml);
  const removedImages = tracking?.removed ?? 0;
  const showMessageImages = () => {
    setRaised({ id: message.id, level: "filtered" });
    if (shouldAskToRemember({ ...imageInput, address: senderAddress })) {
      setAskingFor(message.id);
    }
  };

  const collapsed = preferences.messageHeader === "collapsed";
  // 返信先は、差出人と違うときだけ出す (同じアドレスを指定しているメールが多い)。
  const senders = new Set(
    message.from.map((item) => item.address.toLowerCase()),
  );
  const replyToShown = message.replyTo.some(
    (item) => !senders.has(item.address.toLowerCase()),
  );
  // 代理送信 (Sender) も、差出人と違うときだけ出す。
  const senderShown = (message.sender ?? []).some(
    (item) => !senders.has(item.address.toLowerCase()),
  );
  const unsubscribe = unsubscribeLinks(message.listUnsubscribe ?? []);
  // 送信日時は、届いた日時と 1 分以上ずれているときだけ出す。
  const sentAtShown =
    message.sentAt !== null &&
    Math.abs(Date.parse(message.sentAt) - Date.parse(message.receivedAt)) >=
      60_000;
  /** 差出人、宛先、日時などの表。 */
  const detailRows = (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
      <dt className="text-muted-foreground">差出人</dt>
      <dd className="min-w-0 break-words">
        {message.from.length > 0 ? (
          <ProfileNames
            addresses={message.from}
            check={message.senderCheck ?? null}
            full
            {...profile}
          />
        ) : (
          addressLabel(undefined)
        )}
      </dd>
      <AuthResultsRows
        auth={message.authResults}
        check={message.senderCheck}
        from={message.from[0]}
        iconShown={preferences.senderIconInMessage}
        own={message.from.some((item) =>
          ownAddresses.has(item.address.toLowerCase()),
        )}
      />
      {senderShown && (
        <>
          <dt className="text-muted-foreground">代理送信</dt>
          <dd className="min-w-0 break-words">
            <ProfileNames addresses={message.sender ?? []} full {...profile} />
          </dd>
        </>
      )}
      {message.to.length > 0 && (
        <>
          <dt className="text-muted-foreground">宛先</dt>
          <dd className="min-w-0 break-words">
            <ProfileNames addresses={message.to} full {...profile} />
          </dd>
        </>
      )}
      {message.cc.length > 0 && (
        <>
          <dt className="text-muted-foreground">Cc</dt>
          <dd className="min-w-0 break-words">
            <ProfileNames addresses={message.cc} full {...profile} />
          </dd>
        </>
      )}
      {message.bcc.length > 0 && (
        <>
          <dt className="text-muted-foreground">Bcc</dt>
          <dd className="min-w-0 break-words">
            <ProfileNames addresses={message.bcc} full {...profile} />
          </dd>
        </>
      )}
      {replyToShown && (
        <>
          <dt className="text-muted-foreground">返信先</dt>
          <dd className="min-w-0 break-words">
            <ProfileNames addresses={message.replyTo} full {...profile} />
          </dd>
        </>
      )}
      <dt className="text-muted-foreground">
        {sentAtShown ? "受信日時" : "日時"}
      </dt>
      <dd>
        <ExactTime value={message.receivedAt}>
          {formatFullDate(message.receivedAt, dateStyle)}
        </ExactTime>
      </dd>
      {sentAtShown && message.sentAt && (
        <>
          <dt className="text-muted-foreground">送信日時</dt>
          <dd>
            <ExactTime value={message.sentAt}>
              {formatFullDate(message.sentAt, dateStyle)}
            </ExactTime>
          </dd>
        </>
      )}
      {message.listId && (
        <>
          <dt className="text-muted-foreground">メーリングリスト</dt>
          <dd className="min-w-0 break-words">{message.listId}</dd>
        </>
      )}
      {unsubscribe.length > 0 && (
        <>
          <dt className="text-muted-foreground">配信停止</dt>
          <dd className="flex min-w-0 flex-wrap gap-x-3 gap-y-1">
            {unsubscribe.map((link) => (
              <a
                key={link.href}
                href={link.href}
                // mailto はメールソフトが開くので、新しいタブは要らない。
                target={link.href.startsWith("https:") ? "_blank" : undefined}
                rel="noopener noreferrer"
                title={link.href}
                className="min-w-0 break-words underline underline-offset-2 hover:text-foreground"
              >
                {link.label}
              </a>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
  const toggle = (
    <Hint label={collapsed ? "見出しを展開" : "見出しを折りたたむ"}>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-expanded={!collapsed}
        aria-label={collapsed ? "見出しを展開" : "見出しを折りたたむ"}
        onClick={() =>
          updatePreferences({
            messageHeader: collapsed ? "expanded" : "collapsed",
          })
        }
        className="shrink-0 text-muted-foreground"
      >
        <ChevronDownIcon
          className={cn("transition-transform", !collapsed && "rotate-180")}
        />
      </Button>
    </Hint>
  );

  return (
    <article
      // 印刷 (Ctrl+P) で、表示している本文 (読み込んだ画像を含む) を見つけるための印。
      data-message-print={message.id}
      // 本文のリンクを、このアカウントに選んだブラウザーのプロファイルで開く (デスクトップ版)。
      data-link-account={message.accountId}
      className={cn(
        "flex flex-col",
        // 見出しと本文をまとめてスクロールさせる (見出しは固定しない)。
        !inThread && "min-h-0 flex-1 overflow-y-auto",
      )}
    >
      {/* 会話の中では、件名と差出人は会話側の見出しに出ている。 */}
      {!inThread && (
        <header
          data-find-scope=""
          className="@container shrink-0 border-b px-4 py-3 sm:px-6"
        >
          {collapsed ? (
            <div className="flex flex-col gap-1">
              <div className="flex items-center gap-1.5 text-muted-foreground text-sm">
                {preferences.senderIconInMessage ? (
                  <SenderAvatar
                    address={message.from[0]}
                    check={message.senderCheck}
                    own={sentByMe}
                    // 小さいので印は重ねず、名前の横の印 (VerifiedSenderMark など) で示す。
                    className="size-5 text-[10px]"
                  />
                ) : (
                  <UserRoundIcon
                    className="size-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span className="sr-only">差出人</span>
                {/* 長い差出人名は省略する (日時と広げるボタンは必ず収める)。 */}
                <span className="flex min-w-0 font-medium text-foreground">
                  {message.from[0] ? (
                    <ProfileName
                      address={message.from[0]}
                      check={message.senderCheck ?? null}
                      className="truncate"
                      {...profile}
                    />
                  ) : (
                    <span className="truncate">{addressLabel(undefined)}</span>
                  )}
                </span>
                <VerifiedSenderMark
                  address={message.from[0]}
                  check={message.senderCheck}
                  iconShown={preferences.senderIconInMessage}
                />
                <SenderWarningMark check={message.senderCheck} />
                {message.to.length > 0 && (
                  <>
                    <span aria-hidden="true" className="shrink-0">
                      ・
                    </span>
                    <Hint label={mailbox ? mailboxLabel(mailbox) : null}>
                      <span className="shrink-0">
                        <MailboxMark
                          mailbox={mailbox}
                          className="size-4 shrink-0"
                        />
                      </span>
                    </Hint>
                    <span className="sr-only">宛先</span>
                    {/* 宛先は余った幅だけを使う (差出人を先に縮めない)。 */}
                    <span className="min-w-0 flex-1 truncate">
                      <ProfileNames
                        addresses={message.to}
                        separator="、"
                        {...profile}
                      />
                    </span>
                  </>
                )}
                {message.to.length === 0 && <span className="flex-1" />}
                {/* 一昨日までは「昨日 18:40」、それより前は長い日付と短い時刻 (幅では変えない)。 */}
                <ExactTime
                  value={message.receivedAt}
                  className="shrink-0 whitespace-nowrap text-xs tabular-nums"
                >
                  {formatHeaderDate(message.receivedAt, new Date(), dateStyle)}
                </ExactTime>
                {toggle}
              </div>
              <h2 className="line-clamp-2 font-semibold text-xl leading-snug">
                {message.subject || "(件名なし)"}
              </h2>
            </div>
          ) : (
            <div className="flex flex-col gap-3 py-1 sm:py-3">
              <div className="flex items-start gap-2">
                <h2 className="min-w-0 flex-1 font-semibold text-xl leading-snug">
                  {message.subject || "(件名なし)"}
                </h2>
                {toggle}
              </div>
              {meta}
              {preferences.senderIconInMessage ? (
                <div className="flex items-start gap-3">
                  <SenderAvatar
                    address={message.from[0]}
                    check={message.senderCheck}
                    own={sentByMe}
                    badge
                    className="size-10 text-base"
                  />
                  <div className="min-w-0 flex-1">{detailRows}</div>
                </div>
              ) : (
                detailRows
              )}
            </div>
          )}
        </header>
      )}

      {inThread && details && (
        <div
          className="pr-4 pb-3 pl-16 sm:pr-6 sm:pl-[4.5rem]"
          data-slot="thread-details"
        >
          {detailRows}
        </div>
      )}

      <SenderWarningBanner check={message.senderCheck} from={message.from[0]} />

      {invite && (
        <InviteCard
          key={message.id}
          invite={invite}
          accountId={message.accountId}
          messageId={message.id}
          onReload={reloadInvite}
        />
      )}

      {message.bodyFetchedAt === null ? (
        <output className="block p-4 text-muted-foreground text-sm sm:p-6">
          本文を取得中です。取得が終わると自動で表示されます。
        </output>
      ) : srcDoc ? (
        <>
          {askingFor === message.id && senderAddress ? (
            <RememberImagesBanner
              address={senderAddress}
              onDone={() => setAskingFor(null)}
            />
          ) : imageLevel === "none" && remoteImages ? (
            <ImageBanner
              icon={ImageOffIcon}
              text={`${
                junk
                  ? `${junkReason}、外部の画像は表示していません。`
                  : "外部の画像は表示していません。表示すると、開封したことが差出人に伝わる場合があります。"
              }${
                removedImages > 0
                  ? `追跡用と判定した画像が ${removedImages} 個あります。`
                  : ""
              }`}
            >
              {/* 追跡用の画像があるときは二段構え: まず追跡用以外を表示し、
                  追跡用は次の帯の「外した画像も表示」で表示する。 */}
              <Button variant="outline" size="sm" onClick={showMessageImages}>
                {removedImages > 0
                  ? "追跡用以外の画像を表示"
                  : "このメールの画像を表示"}
              </Button>
            </ImageBanner>
          ) : imageLevel === "filtered" && removedImages > 0 ? (
            <ImageBanner
              icon={ShieldCheckIcon}
              text={`追跡用と判定した画像を ${removedImages} 個表示していません。`}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => setRaised({ id: message.id, level: "all" })}
              >
                外した画像も表示
              </Button>
            </ImageBanner>
          ) : null}
          {linksDisabled && disabledLinks > 0 && (
            <ImageBanner
              icon={Link2OffIcon}
              text={`${junkReason}、リンクを無効にしています。リンクを押すと URL を確認できます。`}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => setLinksEnabledFor(message.id)}
              >
                リンクを有効にする
              </Button>
            </ImageBanner>
          )}
          {/* スクリプトの実行もこのアプリのデータへのアクセスも禁止する。
              許可するのは、本文内のリンクを新しいタブで開くことだけ。 */}
          <BodyFrame
            srcDoc={srcDoc}
            fill={!inThread}
            embeddedUrls={embeddedUrls}
            linksDisabled={linksDisabled}
            autoFit={autoFit}
          />
        </>
      ) : message.bodyText ? (
        <>
          {linksDisabled && textHasLinks && (
            <ImageBanner
              icon={Link2OffIcon}
              text={`${junkReason}、本文の URL をリンクにしていません。`}
            >
              <Button
                variant="outline"
                size="sm"
                onClick={() => setLinksEnabledFor(message.id)}
              >
                リンクを有効にする
              </Button>
            </ImageBanner>
          )}
          {/* テキストの本文は iframe ではなくこの画面に描くので、メールの中の検索の対象に入れる。 */}
          <div
            data-find-scope=""
            className={inThread ? "px-4 pb-4 sm:px-6" : "flex-1 p-4 sm:p-6"}
          >
            <PlainTextBody
              links={!linksDisabled}
              text={message.bodyText}
              style={{
                fontFamily: bodyFontFamily(preferences),
                fontSize: preferences.bodyFontSize,
                lineHeight: preferences.bodyLineHeight,
              }}
            />
          </div>
        </>
      ) : (
        <p className="p-4 text-muted-foreground text-sm sm:p-6">
          本文はありません。
        </p>
      )}
      <MessageAttachments
        messageId={message.id}
        files={invite ? withoutInvitePart(listed) : listed}
        inThread={inThread}
      />
    </article>
  );
}

/** 本文の上に出す、外部の画像についての帯。 */
function ImageBanner({
  icon: Icon,
  text,
  children,
}: {
  icon: typeof ImageOffIcon;
  text: string;
  children: ReactNode;
}) {
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b bg-muted/50 px-4 py-2 sm:px-6">
      <Icon
        className="size-4 shrink-0 text-muted-foreground"
        aria-hidden="true"
      />
      <p className="min-w-48 flex-1 text-muted-foreground text-sm">{text}</p>
      {children}
    </div>
  );
}

/**
 * 「このメールの画像を表示」を押した直後に、この差出人の画像を今後も表示するかを聞く帯
 * (外部の画像の設定が「常に確認」のとき)。選んだら保存して帯を消す。
 */
function RememberImagesBanner({
  address,
  onDone,
}: {
  address: string;
  onDone: () => void;
}) {
  const lower = address.trim().toLowerCase();
  const domain = imageSenderDomain(lower);
  const remember = (kind: "address" | "domain", value: string) => {
    onDone();
    void addImageSender(kind, value).then((saved) => {
      if (!saved) {
        showNotice(
          "画像を常に表示する差出人を保存できませんでした。通信の状態を確認して、もう一度お試しください。",
        );
      }
    });
  };
  return (
    <ImageBanner icon={ImageIcon} text="今後も画像を表示しますか?">
      <div className="flex min-w-0 max-w-full flex-wrap gap-2">
        <Button
          variant="outline"
          size="sm"
          className="min-w-0 max-w-full"
          onClick={() => remember("address", lower)}
        >
          <span className="truncate">{lower} を常に表示</span>
        </Button>
        {domain && !isSharedMailDomain(domain) && (
          <Button
            variant="outline"
            size="sm"
            className="min-w-0 max-w-full"
            onClick={() => remember("domain", domain)}
          >
            <span className="truncate">{domain} を常に表示</span>
          </Button>
        )}
        <Button variant="ghost" size="sm" onClick={onDone}>
          今回だけ
        </Button>
      </div>
    </ImageBanner>
  );
}
