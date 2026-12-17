import {
  type Account,
  type Address,
  type ComposeFormat,
  isReceiveOnly,
  type MessageDetail,
  type OutgoingMail,
  type RecipientField,
  type SaveDraftInput,
  type ServerDraft,
  type SignatureRule,
  type UploadedAttachment,
} from "@/lib/api";
import { splitAttachments } from "@/lib/attachments";
import { currentDateStyle } from "@/lib/date-format-settings";
import { addressFull, formatFullDate } from "@/lib/format";
import { safeHref } from "@/lib/link-href";
import {
  isColor,
  originalAttributes,
  originalDeclarations,
  originalImageUrl,
} from "@/lib/original-style";
import { type ResolvedSignature, resolveSignature } from "@/lib/signatures";
import { filterTrackingImages } from "@/lib/tracking-images";
import { randomUuid } from "@/lib/uuid";

/** 作成画面の種類。reply と replyAll は、送信時にはどちらも「返信」として扱う。 */
export type ComposeMode = "new" | "reply" | "replyAll" | "forward";

export type { RecipientField };

/** 作成中のメール。 */
export type ComposeDraft = {
  /**
   * 下書きの ID で、送信ごとの一意な ID にもなる。
   * 同じ下書きを送り直しても、別の端末から送っても、二重に送られない。
   */
  idempotencyKey: string;
  accountId: string;
  to: RecipientField;
  cc: RecipientField;
  bcc: RecipientField;
  subject: string;
  /** 本文 (書式付き)。送信するときにテキスト版も作る。 */
  html: string;
  /** サーバーに受け取ってもらった添付ファイル。 */
  attachments: UploadedAttachment[];
  /**
   * 転送する元のメールの添付ファイルのうち、まだ送信用に複製してもらっていないもの。
   * 作成画面が複製を頼み、終わったら attachments へ移す。
   */
  forwardAttachments?: {
    messageId: string;
    files: UploadedAttachment[];
  } | null;
  mode: "new" | "reply" | "forward";
  /**
   * 書いている形式。text ならテキストだけで書き、本文は text に入る (html は使わない)。
   * 無ければ書式付き (以前の版で保存した下書き)。
   */
  format?: ComposeFormat;
  /** テキストで書いている本文。format が text のときだけ使う。 */
  text?: string;
  /** 返信・転送の元になったメッセージ。 */
  sourceMessageId: string | null;
  /**
   * 返信・転送の元になった会話のキー。会話ごとの署名を探すために使う。
   * サーバーには保存しないので、保存した下書きを開き直すと無くなる。
   */
  threadKey?: string | null;
};

/** 1 通あたりの添付ファイルの合計の上限 (サーバー側と同じ値)。 */
export const MAX_ATTACHMENTS_BYTES = 25 * 1024 * 1024;
/** Microsoft のアカウントで送る場合の上限。 */
export const MAX_GRAPH_ATTACHMENTS_BYTES = 3 * 1024 * 1024;
export const MAX_ATTACHMENT_COUNT = 20;

/** IMAP と POP3 のアカウントは SMTP で送るので、どちらも MAX_ATTACHMENTS_BYTES。 */
export function attachmentLimit(account: Pick<Account, "protocol">): number {
  return account.protocol === "graph"
    ? MAX_GRAPH_ATTACHMENTS_BYTES
    : MAX_ATTACHMENTS_BYTES;
}

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/;

/** 区切り文字 (, ; 改行) で分ける。引用符と <> の中の区切り文字は無視する。 */
function splitList(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  let angle = false;
  for (const char of input) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === "<") angle = true;
    else if (!quoted && char === ">") angle = false;
    if (!quoted && !angle && (char === "," || char === ";" || char === "\n")) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/**
 * 宛先の入力を解釈する。「名前 <a@example.com>」と「a@example.com」の形を受け付ける。
 * 解釈できなかったものは invalid に入れて返す。
 */
export function parseAddressList(input: string): {
  addresses: Address[];
  invalid: string[];
} {
  const addresses: Address[] = [];
  const invalid: string[] = [];
  const seen = new Set<string>();
  for (const part of splitList(input)) {
    const match = /^(.*)<([^<>]+)>$/.exec(part);
    const address = (match?.[2] ?? part).trim();
    const name = (match?.[1] ?? "")
      .trim()
      .replace(/^"(.*)"$/, "$1")
      .trim();
    if (!ADDRESS.test(address)) {
      invalid.push(part);
      continue;
    }
    // 同じ宛先を 2 回入れても、送るのは 1 通にする。
    if (seen.has(address.toLowerCase())) continue;
    seen.add(address.toLowerCase());
    addresses.push(name ? { name, address } : { address });
  }
  return { addresses, invalid };
}

/** 宛先を足す。すでにある宛先は足さない。 */
export function mergeAddresses(
  current: Address[],
  added: Address[],
): Address[] {
  const seen = new Set(current.map((entry) => entry.address.toLowerCase()));
  const result = [...current];
  for (const entry of added) {
    const key = entry.address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(entry);
  }
  return result;
}

/**
 * 宛先の欄を確定する。入力途中の文字列も宛先として解釈し、
 * 解釈できないものが残っていれば invalid に入れて返す。
 */
export function resolveRecipients(field: RecipientField): {
  addresses: Address[];
  invalid: string[];
} {
  const parsed = parseAddressList(field.text);
  return {
    addresses: mergeAddresses(field.list, parsed.addresses),
    invalid: parsed.invalid,
  };
}

function withPrefix(subject: string, prefix: "Re" | "Fwd"): string {
  const pattern =
    prefix === "Re" ? /^\s*re\s*[:：]/i : /^\s*(fwd?|fw)\s*[:：]/i;
  return pattern.test(subject) ? subject : `${prefix}: ${subject}`.trimEnd();
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** テキストを、1 行ずつの <div> にする (空行は <div><br></div>)。 */
function linesToHtml(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .trimEnd()
    .split("\n")
    .map((line) => `<div>${line ? escapeHtml(line) : "<br>"}</div>`)
    .join("");
}

const EMPTY_LINE = "<div><br></div>";
const EMPTY_LINES = `${EMPTY_LINE}${EMPTY_LINE}`;
const field = (list: Address[] = []): RecipientField => ({ list, text: "" });

/**
 * 署名を持つアカウント (作成画面で使う分だけ)。protocol と smtpHost は、受信専用
 * (送信できない) かを見分けるのに使う。無ければ送信できるアカウントとして扱う。
 */
type SignatureAccount = Pick<Account, "id" | "email"> &
  Partial<Pick<Account, "protocol" | "smtpHost">> & {
    signatureHtml?: string | null;
  };

/** 受信専用のアカウントから送ろうとして、サーバーに断られた (receive_only) ときの案内。 */
export const RECEIVE_ONLY_SEND_ERROR =
  "このアカウントは受信専用のため、送信できません。差出人を別のアカウントにしてください。";

/** 送信できるアカウント (受信専用ではないもの) が 1 つも無いときの案内。 */
export const NO_SENDABLE_ACCOUNT =
  "送信できるアカウントがありません。送信サーバーを設定したアカウントを追加してください。";

/** 差出人にできる (受信専用ではない) アカウントか。 */
export function canSendFrom(
  account: Partial<Pick<Account, "protocol" | "smtpHost">>,
): boolean {
  return !isReceiveOnly(account);
}

/** 差出人に選べるアカウント。受信専用のアカウントを除き、並びはそのまま。 */
export function sendableAccounts<
  T extends Partial<Pick<Account, "protocol" | "smtpHost">>,
>(accounts: readonly T[]): T[] {
  return accounts.filter(canSendFrom);
}

/**
 * 差出人にするアカウントを決める。preferredId のアカウントから送れればそれを、
 * 受信専用 (または見つからない) なら、送信できるアカウントのうち先頭のものを使う。
 * 送信できるアカウントが 1 つも無ければ null。
 */
export function senderAccount<
  T extends Pick<Account, "id"> &
    Partial<Pick<Account, "protocol" | "smtpHost">>,
>(accounts: readonly T[], preferredId?: string | null): T | null {
  const preferred = accounts.find((entry) => entry.id === preferredId);
  if (preferred && canSendFrom(preferred)) return preferred;
  return accounts.find(canSendFrom) ?? null;
}

/**
 * 本文に入れる署名。data-signature は、差出人を変えたときに署名を入れ替える目印。
 * 署名が無ければ空文字列。
 */
function signatureBlock(signatureHtml: string | null | undefined): string {
  const html = signatureHtml ? sanitizeHtml(signatureHtml, { rich: true }) : "";
  if (!htmlHasContent(html)) return "";
  return `<div data-signature="">${html}</div>`;
}

/** 文字が 1 つでもあるか (空行だけの HTML は中身なしとして扱う)。 */
export function htmlHasContent(html: string): boolean {
  return html.replace(/<[^>]*>/g, "").replace(/&nbsp;|\s/g, "") !== "";
}

/** 書き始める場所 (空行) と署名。署名は 1 行あけて入れる。 */
function draftHead(signatureHtml: string | null | undefined): string {
  const signature = signatureBlock(signatureHtml);
  return signature ? `${EMPTY_LINES}${signature}` : "";
}

export function newDraft(
  accountId: string,
  signatureHtml?: string | null,
): ComposeDraft {
  return {
    idempotencyKey: randomUuid(),
    accountId,
    to: field(),
    cc: field(),
    bcc: field(),
    subject: "",
    html: draftHead(signatureHtml),
    attachments: [],
    mode: "new",
    sourceMessageId: null,
  };
}

/**
 * ほかのアプリから頼まれたあて先・件名・本文 (mailto: など、lib/mailto.ts) を新しい下書きに入れる。
 * 本文は書き始める場所 (署名の前) に入れる。読めなかったあて先は、欄の入力中の文字として残す。
 */
export function withComposeRequest(
  draft: ComposeDraft,
  request: {
    to: readonly string[];
    cc: readonly string[];
    bcc: readonly string[];
    subject: string;
    body: string;
  },
): ComposeDraft {
  const recipients = (list: readonly string[]): RecipientField => {
    const { addresses, invalid } = parseAddressList(list.join("\n"));
    return { list: addresses, text: invalid.join(", ") };
  };
  const body = request.body.replace(/\r\n?/g, "\n").trimEnd();
  return {
    ...draft,
    to: recipients(request.to),
    cc: recipients(request.cc),
    bcc: recipients(request.bcc),
    subject: request.subject,
    html: body === "" ? draft.html : `${linesToHtml(body)}${draft.html}`,
  };
}

/** 元のメールの引用の仕方。 */
export type QuoteOptions = {
  /** 画像・色・背景色・表のレイアウトを保ち、元のメールの見た目のまま引用する。 */
  original?: boolean;
  /**
   * 作成画面で外部の画像を読み込むか。元のメールを開いたときに外部の画像を表示していなければ
   * false にする (引用の画像は、送るときに読み込める形に戻す)。
   */
  loadImages?: boolean;
};

/** 引用や転送に入れる、元のメールの本文 (書式付き)。 */
function quotedBodyOf(
  message: MessageDetail,
  quote: QuoteOptions = {},
): string {
  if (message.bodyHtml?.trim()) {
    if (quote.original) {
      // 開封の追跡用の画像は、引用しても役に立たないので必ず外す。
      const source = filterTrackingImages(
        message.bodyHtml,
        message.imageCheck?.blocked ?? [],
      ).html;
      const html = sanitizeHtml(source, {
        original: true,
        deferImages: !quote.loadImages,
      });
      if (htmlHasContent(html) || /<img\s/.test(html)) return html;
    } else {
      const html = sanitizeHtml(message.bodyHtml);
      if (htmlHasContent(html)) return html;
    }
  }
  return linesToHtml(message.bodyText ?? "");
}

/**
 * 返信・全員に返信・転送の下書きを作る。
 * 元のメールが HTML なら書式を保ったまま引用し、テキストだけなら 1 行ずつ引用する。
 * 並びは「書き始める空行、署名、元のメール」。
 */
export function buildDraftFrom(
  mode: Exclude<ComposeMode, "new">,
  message: MessageDetail,
  accounts: SignatureAccount[],
  /** 連絡先ごと、会話ごとの署名。アカウントの署名より優先して使う。 */
  rules: readonly SignatureRule[] = [],
  quote: QuoteOptions = {},
): ComposeDraft {
  // 受信したアカウントが受信専用なら、送信できるほかのアカウントから返信・転送する。
  // 送信できるアカウントが無ければ、受信したアカウントのまま (作成画面で送れないことを知らせる)。
  const account =
    senderAccount(accounts, message.accountId) ??
    accounts.find((entry) => entry.id === message.accountId) ??
    accounts[0];
  const draft = newDraft(account?.id ?? message.accountId);
  draft.sourceMessageId = message.id;
  // 別のアカウントから送るときは、この会話の署名は当てはまらない。
  draft.threadKey =
    account?.id === message.accountId ? message.threadKey : null;
  const sender = message.from[0];
  const date = formatFullDate(
    message.sentAt ?? message.receivedAt,
    currentDateStyle(),
  );
  const headFor = (to: Address[]) =>
    draftHead(
      resolveSignature({
        rules,
        accountId: draft.accountId,
        accountSignature: account?.signatureHtml,
        threadKey: draft.threadKey,
        to,
      }).html,
    ) || EMPTY_LINE;
  const body = quotedBodyOf(message, quote);

  if (mode === "forward") {
    const header = [
      "---------- 転送メッセージ ----------",
      `差出人: ${message.from.map(addressFull).join(", ")}`,
      `日時: ${date}`,
      `件名: ${message.subject}`,
      `宛先: ${message.to.map(addressFull).join(", ")}`,
      ...(message.cc.length > 0
        ? [`Cc: ${message.cc.map(addressFull).join(", ")}`]
        : []),
    ].join("\n");
    // 本文に埋め込まれた画像 (署名のロゴなど) は、引用した本文には入らないので付けない。
    const files = splitAttachments(
      message.bodyHtml,
      message.attachments,
    ).listed.map((file) => ({
      id: file.id,
      filename: file.filename || "attachment",
      contentType: file.contentType,
      size: file.size,
    }));
    return {
      ...draft,
      mode: "forward",
      forwardAttachments:
        files.length > 0 ? { messageId: message.id, files } : null,
      subject: withPrefix(message.subject, "Fwd"),
      html: `${headFor([])}${EMPTY_LINE}<div data-quote="">${linesToHtml(header)}${EMPTY_LINE}${body}</div>`,
    };
  }

  const own = new Set(accounts.map((entry) => entry.email.toLowerCase()));
  const isOwn = (entry: Address) => own.has(entry.address.toLowerCase());
  // 自分が送ったメールへの返信は、元の宛先へ送る。
  const fromSelf = message.from.length > 0 && message.from.every(isOwn);
  const to = fromSelf
    ? message.to
    : message.replyTo.length > 0
      ? message.replyTo
      : message.from;
  let cc: Address[] = [];
  if (mode === "replyAll") {
    const taken = new Set(to.map((entry) => entry.address.toLowerCase()));
    const rest = fromSelf ? message.cc : [...message.to, ...message.cc];
    cc = rest.filter((entry) => {
      const key = entry.address.toLowerCase();
      if (isOwn(entry) || taken.has(key)) return false;
      taken.add(key);
      return true;
    });
  }
  const attribution = `${date} ${sender ? addressFull(sender) : ""}:`;
  return {
    ...draft,
    mode: "reply",
    to: field(to),
    cc: field(cc),
    subject: withPrefix(message.subject, "Re"),
    html: `${headFor(to)}${EMPTY_LINE}<div data-quote=""><div>${escapeHtml(attribution)}</div><blockquote>${body}</blockquote></div>`,
  };
}

/**
 * 本文の下の返信欄に書いた文章を、返信の下書きの先頭に入れる。
 * 下書きの先頭にある「書き始める空行」は、書いた文章と入れ替える。
 */
export function withReplyText(draft: ComposeDraft, text: string): ComposeDraft {
  if (text.trim() === "") return draft;
  const rest = draft.html.startsWith(EMPTY_LINE)
    ? draft.html.slice(EMPTY_LINE.length)
    : draft.html;
  return { ...draft, html: `${linesToHtml(text)}${rest}` };
}

/**
 * 本文の署名を入れ替える (差出人を変えたとき)。
 * 署名が入っていなければ、引用の前 (引用が無ければ末尾) に入れる。
 */
export function replaceSignature(
  html: string,
  signatureHtml: string | null | undefined,
): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const next = signatureBlock(signatureHtml);
  const current = doc.body.querySelector("[data-signature]");
  if (current) {
    current.outerHTML = next;
    return doc.body.innerHTML;
  }
  if (!next) return html;
  const quote = doc.body.querySelector("[data-quote]");
  if (quote) {
    quote.insertAdjacentHTML("beforebegin", `${next}${EMPTY_LINE}`);
    return doc.body.innerHTML;
  }
  return `${html || EMPTY_LINE}${EMPTY_LINE}${next}`;
}

/** 書いているメールの差出人・会話・宛先から、入れる署名を決める。 */
export function draftSignature(
  draft: Pick<ComposeDraft, "accountId" | "threadKey" | "to">,
  accounts: SignatureAccount[],
  rules: readonly SignatureRule[],
): ResolvedSignature {
  return resolveSignature({
    rules,
    accountId: draft.accountId,
    accountSignature: accounts.find((entry) => entry.id === draft.accountId)
      ?.signatureHtml,
    threadKey: draft.threadKey,
    to: draft.to.list,
  });
}

/** 送信できなかったメールを、編集して再送信ための下書きに戻す。 */
export function draftFromOutgoing(mail: OutgoingMail): ComposeDraft {
  return {
    // 前回の送信とは別の依頼として扱ってもらうため、ID は作り直す。
    idempotencyKey: randomUuid(),
    accountId: mail.accountId,
    to: field(mail.to),
    cc: field(mail.cc),
    bcc: field(mail.bcc),
    subject: mail.subject,
    html: mail.html ?? textToHtml(mail.text),
    // テキストだけで送ったメールは、テキストのまま編集に戻す。
    ...(mail.html === null ? { format: "text" as const, text: mail.text } : {}),
    attachments: mail.attachments,
    mode: mail.mode,
    sourceMessageId: mail.sourceMessageId,
  };
}

// ---------------------------------------------------------------------------
// HTML の扱い (ブラウザーでのみ動く)
// 文書は解釈するだけで画面には挿入しないので、スクリプトや画像の読み込みは起きない。
// ---------------------------------------------------------------------------

const DROPPED = new Set(["script", "style", "head", "title", "template"]);
const BLOCKS = new Set(
  "address,article,blockquote,center,div,dd,dl,dt,h1,h2,h3,h4,h5,h6,hr,li,ol,p,pre,section,table,tr,ul".split(
    ",",
  ),
);

function quoteLine(line: string): string {
  return line.startsWith(">") ? `>${line}` : `> ${line}`;
}

/** 要素の中身を、行の一覧にする。 */
function linesOf(parent: Node): string[] {
  const out: string[] = [];
  let current = "";
  const flush = () => {
    if (current !== "") out.push(current);
    current = "";
  };
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      current += (node.nodeValue ?? "").replace(/\s*\n\s*/g, " ");
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (DROPPED.has(tag)) continue;
    if (tag === "br") {
      out.push(current);
      current = "";
      continue;
    }
    if (!BLOCKS.has(tag)) {
      const inner = linesOf(element);
      const href = tag === "a" ? safeHref(element.getAttribute("href")) : null;
      const first = inner.shift() ?? "";
      current += first;
      for (const line of inner) {
        out.push(current);
        current = line;
      }
      // リンクは、表示と違う行き先のときだけ行き先を添える。
      if (href) {
        const label = [first, ...inner].join(" ").trim();
        const target = href.replace(/^(?:mailto|tel):/i, "");
        // 電話番号は、表示に - や空白があっても数字が同じなら同じ行き先とみなす。
        const samePhone =
          /^tel:/i.test(href) &&
          label.replace(/[^\d+]/g, "") === target.replace(/[^\d+]/g, "");
        if (label !== href && label !== target && !samePhone)
          current += ` (${href})`;
      }
      if (tag === "td" || tag === "th") current += " ";
      continue;
    }
    flush();
    // 整形済みの文 (pre) は、改行をそのまま行にする。
    let inner =
      tag === "pre"
        ? (element.textContent ?? "").replace(/\r\n?/g, "\n").split("\n")
        : linesOf(element);
    if (inner.length === 0) inner = tag === "ul" || tag === "ol" ? [] : [""];
    if (tag === "blockquote") inner = inner.map(quoteLine);
    if (tag === "li") {
      // 番号付きリストは「1. 」、箇条書きは「- 」を付ける。2 行目以降は記号の幅だけ下げる。
      const list = element.parentElement;
      const marker =
        list?.tagName === "OL"
          ? `${[...list.children].filter((child) => child.tagName === "LI").indexOf(element) + 1}. `
          : "- ";
      const pad = " ".repeat(marker.length);
      inner = inner.map((line, index) =>
        index === 0 ? `${marker}${line}` : `${pad}${line}`,
      );
    }
    // インデント (作成画面で 1 段 40px) は、1 段につき空白 4 つにする。
    const margin = /margin-left:\s*(\d+)px/i.exec(
      element.getAttribute("style") ?? "",
    );
    if (margin) {
      const levels = Math.min(8, Math.round(Number(margin[1]) / 40));
      const pad = " ".repeat(levels * 4);
      if (pad) inner = inner.map((line) => `${pad}${line}`);
    }
    out.push(...inner);
  }
  flush();
  return out;
}

/**
 * HTML をテキストに直す。引用 (blockquote) は行頭に > を付ける。
 * keepLeadingLines なら、先頭の空行を残す (書き始める場所の空行を、テキストで書くときにも残すため)。
 */
export function htmlToText(
  html: string,
  options: { keepLeadingLines?: boolean } = {},
): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const text = linesOf(doc.body)
    .map((line) => line.replace(/\u00a0/g, " ").trimEnd())
    .join("\n")
    .replace(/\n{4,}/g, "\n\n\n");
  return options.keepLeadingLines ? text.trimEnd() : text.trim();
}

/**
 * 送信する本文に残すタグ。これ以外は、タグだけ外して中身を残す。
 * 見出しや表は作成画面では作れないが、引用した元のメールの形を保つために残す。
 */
const ALLOWED = new Set(
  "a,b,blockquote,br,code,div,em,h1,h2,h3,h4,h5,h6,hr,i,li,ol,p,pre,s,span,strong,sub,sup,table,tbody,td,tfoot,th,thead,tr,u,ul".split(
    ",",
  ),
);
const VOID = new Set(["br", "hr"]);
const QUOTE_STYLE =
  "margin:0 0 0 0.8ex;border-left:2px solid #ccc;padding-left:1ex;color:#555";

const CELL_STYLE = "padding:0 1em 0 0;vertical-align:top";

/**
 * 段落 (作成画面で Enter を押して分けたもの) の余白。Outlook のように、段落のあいだを少し空ける。
 * 相手のメールソフトの標準の余白 (上下 1em など) に左右されないよう、送る本文に直接書く。
 * 作成画面の見た目 (editor.tsx の [&_p]) と合わせること。
 */
export const PARAGRAPH_STYLE = "margin:0 0 1em";

/**
 * 残す style の項目。値は決まった語だけを通すので、url() などは入らない。
 * 色・大きさ・インデントは、作成画面で自分が付けたもの (rich) だけに残す。受け取ったメールを
 * 引用するときは落とす (暗い画面の作成画面で読めなくなったり、文字が極端に大きくなったりするため)。
 */
const STYLE_VALUES: Record<string, RegExp> = {
  "font-weight": /^(normal|bold|bolder|lighter|[1-9]00)$/,
  "font-style": /^(normal|italic|oblique)$/,
  "text-decoration":
    /^(none|underline|line-through|underline line-through|line-through underline)$/,
  "text-decoration-line":
    /^(none|underline|line-through|underline line-through|line-through underline)$/,
  "text-align": /^(left|right|center|justify|start|end)$/,
};

const COLOR_VALUE =
  /^(#[0-9a-f]{3}|#[0-9a-f]{6}|rgba?\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*(,\s*(0|1|0?\.\d+)\s*)?\))$/;

const RICH_STYLE_VALUES: Record<string, RegExp> = {
  ...STYLE_VALUES,
  color: COLOR_VALUE,
  "background-color": COLOR_VALUE,
  "font-size": /^(x-small|small|medium|large|x-large|xx-large|xxx-large)$/,
  "margin-left": /^([1-9][0-9]?|[1-3][0-9]{2})px$/,
};

/** font 要素の size (1〜7) に当たる大きさ。 */
const FONT_SIZES = [
  "x-small",
  "x-small",
  "small",
  "medium",
  "large",
  "x-large",
  "xx-large",
  "xxx-large",
];

type SanitizeOptions = {
  /** 作成画面で書いた本文や署名。色・大きさ・インデントも残す。 */
  rich?: boolean;
  /**
   * 元のメールを見た目のまま引用する (画像・色・背景色・表の幅などを残す)。
   * 結果は data-original の目印の要素で包む。
   */
  original?: boolean;
  /** original のとき、外部の画像を作成画面で読み込まないようにする (data-orbit-src に置く)。 */
  deferImages?: boolean;
};

function declarationsOf(element: Element): [string, string][] {
  return (element.getAttribute("style") ?? "")
    .split(";")
    .map((part): [string, string] => {
      const index = part.indexOf(":");
      if (index < 0) return ["", ""];
      return [
        part.slice(0, index).trim().toLowerCase(),
        part
          .slice(index + 1)
          .replace(/!important/i, "")
          .trim()
          .toLowerCase(),
      ];
    })
    .filter(([name]) => name !== "");
}

const ZERO_LENGTH = /^0+(\.0+)?(px|pt|em|rem|%)?$/;

/** style の項目の値 (同じ項目が何度もあれば、後のものが効く)。 */
function lastValue(
  declarations: [string, string][],
  name: string,
): string | undefined {
  for (let i = declarations.length - 1; i >= 0; i--) {
    const [key, value] = declarations[i] ?? ["", ""];
    if (key === name) return value;
  }
  return undefined;
}

/**
 * 受信者に見せないために隠してある要素 (プレビュー用の文など)。引用には入れない。
 * font-size:0 は隠す目的とは限らない (段組みのメールは列のすき間を消すために、外側の td に
 * font-size:0 を付けて中で大きさを付け直す) ので、ここでは見ない (zeroFontOf で文字だけ落とす)。
 * max-height:0 も、overflow:hidden が無ければ中身ははみ出して見えるので、両方あるときだけ隠す。
 */
function isHidden(declarations: [string, string][]): boolean {
  const value = (name: string) => lastValue(declarations, name);
  const display = value("display");
  const visibility = value("visibility");
  const opacity = value("opacity");
  const maxHeight = value("max-height");
  const overflow = value("overflow") ?? value("overflow-y");
  return (
    display === "none" ||
    visibility === "hidden" ||
    (opacity !== undefined && /^0(\.0+)?$/.test(opacity)) ||
    (maxHeight !== undefined &&
      ZERO_LENGTH.test(maxHeight) &&
      (overflow === "hidden" || overflow === "clip"))
  );
}

/**
 * 文字の大きさが 0 か。親から受け継いだ値 (inherited) を、この要素の font-size で上書きする。
 * 0 の間は文字を落とし、中で大きさを付け直した要素の文字は残す。
 */
function zeroFontOf(
  declarations: [string, string][],
  inherited: boolean,
): boolean {
  const size = lastValue(declarations, "font-size");
  if (size === undefined || size === "inherit") return inherited;
  // 相対的な大きさ (em、%、smaller など) は 0 に掛けても 0 のまま。
  if (inherited && /^[\d.]+(em|%)$|^(smaller|larger)$/.test(size)) return true;
  return ZERO_LENGTH.test(size);
}

function styleAttribute(
  declarations: [string, string][],
  /** 残す項目と値。null なら選び終えたものとしてそのまま使う。 */
  allowed: Record<string, RegExp> | null,
): string {
  const kept = allowed
    ? declarations.filter(([name, value]) => allowed[name]?.test(value))
    : declarations;
  if (kept.length === 0) return "";
  return ` style="${escapeHtml(kept.map(([name, value]) => `${name}:${value}`).join(";"))}"`;
}

function spanAttribute(element: Element, name: string): string {
  const value = element.getAttribute(name) ?? "";
  return /^[1-9][0-9]{0,2}$/.test(value) ? ` ${name}="${value}"` : "";
}

/** 元のメールの見た目のまま引用した部分の目印。 */
const ORIGINAL_MARK = "data-original";
/** 作成画面ではまだ読み込まない外部の画像の URL を置く属性 (送るときに src に戻す)。 */
const DEFERRED_SRC = "data-orbit-src";
/** 見た目のまま引用するときだけ残すタグ。 */
const ORIGINAL_ONLY = new Set(["center", "caption", "small", "big", "img"]);

/** 画像の要素を、引用に入れる形にする (見た目のまま引用する部分の中)。 */
function originalImage(element: Element, options: SanitizeOptions): string {
  const alt = element.getAttribute("alt")?.trim() ?? "";
  const placeholder = alt ? escapeHtml(`[画像: ${alt}]`) : "";
  // 作成画面で後回しにしてある画像は、そのまま後回しにする。
  const deferred = originalImageUrl(element.getAttribute(DEFERRED_SRC));
  const source = originalImageUrl(element.getAttribute("src"));
  const url = source ?? deferred;
  if (!url) return placeholder;
  // http の画像と、外部の画像を表示しない設定のメールの画像は、作成画面では読み込まない。
  const defer =
    !source ||
    url.startsWith("http:") ||
    (options.deferImages === true && !url.startsWith("data:"));
  const attribute = defer ? DEFERRED_SRC : "src";
  const style = styleAttribute(
    originalDeclarations(declarationsOf(element)),
    null,
  );
  return `<img ${attribute}="${escapeHtml(url)}"${alt ? ` alt="${escapeHtml(alt)}"` : ""}${originalAttributes(element)}${style}>`;
}

/** body の背景色・文字色・フォントなど (見た目のまま引用するとき、外側の目印の要素に移す)。 */
function bodyLook(body: HTMLElement): string {
  const declarations = originalDeclarations(declarationsOf(body)).filter(
    ([name]) =>
      [
        "background-color",
        "color",
        "font-family",
        "font-size",
        "line-height",
      ].includes(name),
  );
  const bgcolor = body.getAttribute("bgcolor")?.trim().toLowerCase();
  if (
    bgcolor &&
    isColor(bgcolor) &&
    !declarations.some(([name]) => name === "background-color")
  ) {
    declarations.unshift(["background-color", bgcolor]);
  }
  return styleAttribute(declarations, null);
}

function sanitizeNode(
  parent: Node,
  options: SanitizeOptions,
  zeroFont = false,
  original = options.original === true,
): string {
  const allowed = options.rich ? RICH_STYLE_VALUES : STYLE_VALUES;
  let html = "";
  for (const node of parent.childNodes) {
    if (node.nodeType === 3) {
      // 大きさ 0 の文字は見えないので入れない (段組みの列のすき間の空白など)。
      if (!zeroFont) html += escapeHtml(node.nodeValue ?? "");
      continue;
    }
    if (node.nodeType !== 1) continue;
    const element = node as Element;
    const tag = element.tagName.toLowerCase();
    if (DROPPED.has(tag)) continue;
    const declarations = declarationsOf(element);
    if (isHidden(declarations)) continue;
    // 見た目のまま引用した部分 (目印の中) は、作成画面で保存・送信するときも同じ規則で整える。
    const inOriginal =
      original ||
      (tag === "div" && element.hasAttribute(ORIGINAL_MARK) && !!options.rich);
    /** この要素に残す style。見た目のまま引用する部分では、広い規則を使う。 */
    const styleOf = (list: [string, string][]) =>
      inOriginal
        ? styleAttribute(originalDeclarations(list), null)
        : styleAttribute(list, allowed);
    if (tag === "img") {
      if (inOriginal) {
        html += originalImage(element, options);
        continue;
      }
      // 画像は持ち込まない (外部の画像は開封の追跡に使われる)。説明の文字だけ残す。
      const alt = element.getAttribute("alt")?.trim();
      if (alt) html += escapeHtml(`[画像: ${alt}]`);
      continue;
    }
    const inner = sanitizeNode(
      element,
      options,
      zeroFontOf(declarations, zeroFont),
      inOriginal,
    );
    const looks = inOriginal ? originalAttributes(element) : "";
    if (tag === "strike" || tag === "del") {
      // 取り消し線は、ブラウザーによって strike で付く。
      html += `<s${styleOf(declarations)}>${inner}</s>`;
    } else if (tag === "font") {
      // CSS を使わないブラウザーでは、色と大きさが font で付く。span の style に直す。
      const size = Number(element.getAttribute("size"));
      const color = element.getAttribute("color")?.trim().toLowerCase() ?? "";
      const face = element.getAttribute("face")?.trim() ?? "";
      const style = styleOf([
        ...declarations,
        ...(Number.isInteger(size) && size >= 1 && size <= 7
          ? [["font-size", FONT_SIZES[size] ?? "medium"] as [string, string]]
          : []),
        ...(color ? [["color", color] as [string, string]] : []),
        ...(face && inOriginal
          ? [["font-family", face] as [string, string]]
          : []),
      ]);
      html += style ? `<span${style}>${inner}</span>` : inner;
    } else if (!ALLOWED.has(tag) && !(inOriginal && ORIGINAL_ONLY.has(tag))) {
      html += inner;
    } else if (VOID.has(tag)) {
      html += `<${tag}${looks}${inOriginal ? styleOf(declarations) : ""}>`;
    } else if (tag === "a") {
      const href = safeHref(element.getAttribute("href"));
      const style = inOriginal ? styleOf(declarations) : "";
      html += href
        ? `<a href="${escapeHtml(href)}"${style}>${inner}</a>`
        : style
          ? `<span${style}>${inner}</span>`
          : inner;
    } else if (tag === "blockquote") {
      html += `<blockquote style="${QUOTE_STYLE}">${inner}</blockquote>`;
    } else if (tag === "td" || tag === "th") {
      const attributes = `${spanAttribute(element, "colspan")}${spanAttribute(element, "rowspan")}`;
      if (inOriginal) {
        html += `<${tag}${attributes}${looks}${styleOf(declarations)}>${inner}</${tag}>`;
        continue;
      }
      // 相手のメールソフトでも列がくっつかないよう、余白を付ける。
      const kept = declarations
        .filter(([name, value]) => allowed[name]?.test(value))
        .map(([name, value]) => `;${name}:${value}`)
        .join("");
      html += `<${tag}${attributes} style="${CELL_STYLE}${kept}">${inner}</${tag}>`;
    } else if (tag === "p" && options.rich && !inOriginal) {
      const kept = declarations
        .filter(([name, value]) => allowed[name]?.test(value))
        .map(([name, value]) => `;${name}:${value}`)
        .join("");
      html += `<p style="${PARAGRAPH_STYLE}${kept}">${inner}</p>`;
    } else if (tag === "span") {
      // 何も付かない span は、中身だけにする。
      const style = styleOf(declarations);
      html += style ? `<span${style}>${inner}</span>` : inner;
    } else if (tag === "div") {
      // 署名と引用の目印は、差出人を変えたときに署名を入れ替えるために残す。
      const mark = element.hasAttribute("data-signature")
        ? ' data-signature=""'
        : element.hasAttribute("data-quote")
          ? ' data-quote=""'
          : inOriginal && element.hasAttribute(ORIGINAL_MARK)
            ? ` ${ORIGINAL_MARK}=""`
            : "";
      html += `<div${mark}${looks}${styleOf(declarations)}>${inner}</div>`;
    } else {
      html += `<${tag}${looks}${styleOf(declarations)}>${inner}</${tag}>`;
    }
  }
  return html;
}

/**
 * 作成画面の本文を、送信してよい HTML に整える。
 * 太字・斜体・下線・取り消し線・箇条書き・リンク・引用・配置・見出し・表だけを残し、
 * スクリプトと画像は落とす。色・大きさ・インデントは rich のときだけ残す。
 * 元のメールの見た目のまま引用した部分 (data-original の中) は、rich のときも
 * original と同じ広い規則 (original-style.ts) で整え、画像も残す。
 */
export function sanitizeHtml(
  html: string,
  options: SanitizeOptions = {},
): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const body = sanitizeNode(doc.body, options);
  if (!options.original) return body;
  // 見た目のまま引用するときは、目印の要素で包み、body の背景色や文字色をそこへ移す。
  return `<div ${ORIGINAL_MARK}=""${bodyLook(doc.body)}>${body}</div>`;
}

/** 作成画面で読み込まずにおいた画像を、送る本文では読み込める形 (src) に戻す。 */
export function restoreDeferredImages(html: string): string {
  if (!html.includes(DEFERRED_SRC)) return html;
  const doc = new DOMParser().parseFromString(html, "text/html");
  for (const image of doc.body.querySelectorAll(`img[${DEFERRED_SRC}]`)) {
    const url = originalImageUrl(image.getAttribute(DEFERRED_SRC));
    image.removeAttribute(DEFERRED_SRC);
    if (url) image.setAttribute("src", url);
    else image.remove();
  }
  return doc.body.innerHTML;
}

// ---------------------------------------------------------------------------
// 下書きの保存
// 下書きはサーバーに保存し、どの端末からも続きを書けるようにする。
// サーバーへ保存し終えるまでの間だけ、この端末のブラウザーの中にも置いておく
// (保存の前にページを閉じたり、通信できなかったりしても内容を失わないため)。
// ---------------------------------------------------------------------------

/** サーバーにある下書きを、作成画面で開く形にする。 */
export function draftFromServer(draft: ServerDraft): ComposeDraft {
  return {
    idempotencyKey: draft.id,
    accountId: draft.accountId,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    html: draft.html,
    ...(draft.format === "text"
      ? { format: "text" as const, text: draft.text ?? htmlToText(draft.html) }
      : {}),
    attachments: draft.attachments,
    mode: draft.mode,
    sourceMessageId: draft.sourceMessageId,
  };
}

/** 下書きを、サーバーへ保存する形にする (ブラウザーでのみ動く)。 */
export function draftSaveInput(
  draft: ComposeDraft,
  baseRevision: number | null,
): SaveDraftInput {
  const text = isTextDraft(draft) ? (draft.text ?? "") : null;
  const html =
    text === null ? sanitizeHtml(draft.html, { rich: true }) : textToHtml(text);
  return {
    accountId: draft.accountId,
    to: draft.to,
    cc: draft.cc,
    bcc: draft.bcc,
    subject: draft.subject,
    html,
    text: text ?? htmlToText(html),
    attachmentIds: draft.attachments.map((file) => file.id),
    mode: draft.mode,
    format: text === null ? "html" : "text",
    sourceMessageId: draft.sourceMessageId,
    baseRevision,
  };
}

/** まだサーバーへ保存し終えていない下書きと、それが元にしたサーバー側の revision。 */
export type UnsavedDraft = { draft: ComposeDraft; baseRevision: number | null };

const UNSAVED_KEY = "mail.unsaved-drafts.v1";
/** 以前の版が、書きかけのメールを 1 通だけ置いていた場所。 */
const LEGACY_KEY = "mail.compose-draft.v1";

function isField(value: unknown): value is RecipientField {
  const record = value as RecipientField | null;
  return (
    !!record && Array.isArray(record.list) && typeof record.text === "string"
  );
}

function isDraft(value: unknown): value is ComposeDraft {
  const draft = value as ComposeDraft | null;
  return (
    !!draft &&
    typeof draft.idempotencyKey === "string" &&
    typeof draft.accountId === "string" &&
    typeof draft.subject === "string" &&
    typeof draft.html === "string" &&
    isField(draft.to) &&
    isField(draft.cc) &&
    isField(draft.bcc) &&
    Array.isArray(draft.attachments)
  );
}

function readUnsaved(): Record<string, UnsavedDraft> {
  const result: Record<string, UnsavedDraft> = {};
  try {
    const value: unknown = JSON.parse(
      window.localStorage.getItem(UNSAVED_KEY) ?? "{}",
    );
    for (const entry of Object.values(value ?? {})) {
      const { draft, baseRevision } = (entry ?? {}) as Partial<UnsavedDraft>;
      if (!isDraft(draft)) continue;
      result[draft.idempotencyKey] = {
        draft,
        baseRevision: typeof baseRevision === "number" ? baseRevision : null,
      };
    }
    const legacy: unknown = JSON.parse(
      window.localStorage.getItem(LEGACY_KEY) ?? "null",
    );
    if (isDraft(legacy)) {
      result[legacy.idempotencyKey] ??= { draft: legacy, baseRevision: null };
    }
  } catch {
    // 読めなければ、置いてあるものは無い扱いにする。
  }
  return result;
}

function writeUnsaved(entries: Record<string, UnsavedDraft>): boolean {
  try {
    if (Object.keys(entries).length > 0) {
      window.localStorage.setItem(UNSAVED_KEY, JSON.stringify(entries));
    } else {
      window.localStorage.removeItem(UNSAVED_KEY);
    }
    window.localStorage.removeItem(LEGACY_KEY);
    return true;
  } catch {
    return false;
  }
}

/** この端末に置いてある、サーバーへ保存し終えていない下書き。 */
export function loadUnsavedDrafts(): UnsavedDraft[] {
  return Object.values(readUnsaved());
}

/** サーバーへ保存し終えるまでの間、下書きをこの端末に置く。置けたら true。 */
export function storeUnsavedDraft(entry: UnsavedDraft): boolean {
  return writeUnsaved({
    ...readUnsaved(),
    [entry.draft.idempotencyKey]: entry,
  });
}

/** サーバーへ保存し終えた (または破棄・送信した) 下書きを、この端末から消す。 */
export function removeUnsavedDraft(id: string): void {
  const entries = readUnsaved();
  if (!(id in entries)) {
    // 以前の版の置き場だけが残っている場合も、ここで片付ける。
    try {
      window.localStorage.removeItem(LEGACY_KEY);
    } catch {
      // 消せなくても支障は無い。
    }
    return;
  }
  delete entries[id];
  writeUnsaved(entries);
}

// ---------------------------------------------------------------------------
// テキストだけで書く (プレーンテキスト)
// ---------------------------------------------------------------------------

/** テキストで書いている下書きか。 */
export function isTextDraft(draft: Pick<ComposeDraft, "format">): boolean {
  return draft.format === "text";
}

/**
 * テキストを HTML にする。行頭の「>」は引用 (blockquote) に戻す (> の数だけ入れ子にする)。
 * テキストで書いた下書きを、ほかの版の画面や一覧でも読めるように HTML でも持っておくのに使う。
 */
export function textToHtml(text: string): string {
  const lines = text.replace(/\r\n?/g, "\n").trimEnd().split("\n");
  let html = "";
  let depth = 0;
  for (const raw of lines) {
    const match = /^((?:> ?)*)(.*)$/.exec(raw);
    const marks = match?.[1] ?? "";
    const level = (marks.match(/>/g) ?? []).length;
    const line = match?.[2] ?? raw;
    while (depth < level) {
      html += "<blockquote>";
      depth++;
    }
    while (depth > level) {
      html += "</blockquote>";
      depth--;
    }
    html += `<div>${line ? escapeHtml(line) : "<br>"}</div>`;
  }
  while (depth > 0) {
    html += "</blockquote>";
    depth--;
  }
  return html;
}

/** テキストにしたときに失われる書式 (太字、色、リンク、リストなど) があるか。 */
export function hasFormatting(html: string): boolean {
  const doc = new DOMParser().parseFromString(
    sanitizeHtml(html, { rich: true }),
    "text/html",
  );
  const plain = new Set(["DIV", "P", "BR", "BLOCKQUOTE"]);
  for (const element of doc.body.querySelectorAll("*")) {
    if (!plain.has(element.tagName)) return true;
    if (element.tagName !== "BLOCKQUOTE" && element.hasAttribute("style")) {
      return true;
    }
  }
  return false;
}

/**
 * 下書きの形式を変える。書式付きからテキストにすると書式は失われる (引用は行頭の > になる)。
 * テキストから書式付きにすると、行頭の > は引用に戻る。
 */
export function draftAsFormat(
  draft: ComposeDraft,
  format: ComposeFormat,
): ComposeDraft {
  if ((draft.format ?? "html") === format) return draft;
  if (format === "text") {
    return {
      ...draft,
      format: "text",
      text: htmlToText(sanitizeHtml(draft.html, { rich: true }), {
        keepLeadingLines: true,
      }),
    };
  }
  const { text, ...rest } = draft;
  return { ...rest, format: "html", html: textToHtml(text ?? "") };
}

/** 送信に使う本文 (テキストと、書式付きなら HTML)。ブラウザーでのみ動く。 */
export function draftBody(
  draft: ComposeDraft,
  /** 入力欄の今の内容 (書式付きのとき)。無ければ下書きの html。 */
  editorHtml?: string,
): { text: string; html: string | null } {
  if (isTextDraft(draft)) {
    return { text: (draft.text ?? "").trim(), html: null };
  }
  const html = sanitizeHtml(editorHtml ?? draft.html, { rich: true });
  // 作成画面で読み込まずにおいた引用の画像は、相手が読み込める形に戻して送る。
  return { text: htmlToText(html), html: restoreDeferredImages(html) };
}

/**
 * テキストの本文の署名を入れ替える (差出人や宛先を変えたとき)。
 * 前の署名がそのまま残っていれば入れ替え、見つからなければ新しい署名を引用の前
 * (引用が無ければ末尾) に足す。
 */
export function replaceTextSignature(
  text: string,
  beforeHtml: string | null | undefined,
  afterHtml: string | null | undefined,
): string {
  const toText = (html: string | null | undefined) =>
    html && htmlHasContent(html)
      ? htmlToText(sanitizeHtml(html, { rich: true }))
      : "";
  const before = toText(beforeHtml);
  const after = toText(afterHtml);
  if (before && text.includes(before)) {
    if (after) return text.replace(before, after);
    // 署名を外すときは、署名の前の空行も 1 つ減らす。
    return text.includes(`\n\n${before}`)
      ? text.replace(`\n\n${before}`, "")
      : text.replace(before, "");
  }
  if (!after) return text;
  const lines = text.split("\n");
  const quote = lines.findIndex(
    (line, index) =>
      line.startsWith("---------- 転送メッセージ") ||
      (index > 0 && line.startsWith(">")),
  );
  if (quote < 0) return `${text.trimEnd()}\n\n${after}`;
  // 返信では、引用の前の「日時 差出人:」の行の前に入れる。
  const at = lines[quote]?.startsWith(">") ? quote - 1 : quote;
  return [
    ...lines.slice(0, at),
    ...after.split("\n"),
    "",
    ...lines.slice(at),
  ].join("\n");
}
