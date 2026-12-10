/**
 * ほかのアプリから「このあて先にメールを書く」と頼まれたときの中身。
 * mailto: のリンク (RFC 6068) と、Android の「メールを送る」(SENDTO / SEND) の両方をこの形にそろえ、
 * メールの画面 (components/mail/mail-app.tsx) が新しいメールの作成画面を開く。
 *
 * Orbit を OS の既定のメールアプリにしたとき、デスクトップ版はアプリ側 (apps/desktop の default_apps.rs)、
 * Android はアプリ側 (apps/mobile の ComposeIntents.java) から届く。
 */
export type ComposeRequest = {
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  body: string;
  /** 添付ファイルも頼まれたが、引き継げなかった (Android の「共有」)。 */
  attachmentsDropped?: boolean;
};

/** 長すぎる URL は受け付けない (おかしな呼び出しで画面を固めない)。 */
const MAX_URL_LENGTH = 64 * 1024;

/** % の符号を戻す。壊れた符号があれば、その部分はそのまま残す。+ は空白にしない (RFC 6068)。 */
function decode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value.replace(/%[0-9a-f]{2}/gi, (part) => {
      try {
        return decodeURIComponent(part);
      } catch {
        return part;
      }
    });
  }
}

/** あて先の並び (, 区切り) を分ける。引用符の中の , では分けない。 */
function splitAddresses(value: string): string[] {
  const parts: string[] = [];
  let current = "";
  let quoted = false;
  for (const char of value) {
    if (char === '"') quoted = !quoted;
    if (!quoted && (char === "," || char === ";")) {
      parts.push(current);
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current);
  return parts.map((part) => part.trim()).filter(Boolean);
}

/** 同じあて先を 2 度入れない (大文字と小文字は区別しない)。 */
function unique(list: string[]): string[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    const key = item.toLowerCase();
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/**
 * mailto: の URL を読む。mailto: でなければ null。
 * to / cc / bcc / subject / body だけを使い、ほかのヘッダー (In-Reply-To など) は無視する。
 */
export function parseMailto(url: string): ComposeRequest | null {
  const trimmed = url.trim();
  if (trimmed.length > MAX_URL_LENGTH) return null;
  if (!/^mailto:/i.test(trimmed)) return null;
  const rest = trimmed.slice("mailto:".length);
  const mark = rest.indexOf("?");
  const path = mark === -1 ? rest : rest.slice(0, mark);
  const query = mark === -1 ? "" : rest.slice(mark + 1);
  const request: ComposeRequest = {
    to: splitAddresses(decode(path)),
    cc: [],
    bcc: [],
    subject: "",
    body: "",
  };
  for (const pair of query.split("&")) {
    if (pair === "") continue;
    const equal = pair.indexOf("=");
    const name = decode(equal === -1 ? pair : pair.slice(0, equal))
      .trim()
      .toLowerCase();
    const value = decode(equal === -1 ? "" : pair.slice(equal + 1));
    switch (name) {
      case "to":
      case "cc":
      case "bcc":
        request[name].push(...splitAddresses(value));
        break;
      case "subject":
        if (request.subject === "") request.subject = value;
        break;
      case "body":
        request.body =
          request.body === "" ? value : `${request.body}\n${value}`;
        break;
    }
  }
  request.to = unique(request.to);
  request.cc = unique(request.cc);
  request.bcc = unique(request.bcc);
  // 件名は 1 行にする (改行を入れて、ほかのヘッダーを足されないように)。
  request.subject = request.subject.replace(/[\r\n]+/g, " ").trim();
  request.body = request.body.replace(/\r\n?/g, "\n");
  return request;
}

function stringList(value: unknown): string[] {
  if (typeof value === "string") return splitAddresses(value);
  if (Array.isArray(value)) {
    return value.flatMap((item) =>
      typeof item === "string" ? splitAddresses(item) : [],
    );
  }
  return [];
}

/**
 * アプリ側 (Android) から届いた値を読む。url (mailto:) があればそれを読み、
 * extras (to / cc / bcc / subject / body) で足りない所を補う。形が違えば null。
 */
export function composeRequestFromNative(
  value: unknown,
): ComposeRequest | null {
  if (typeof value !== "object" || value === null) return null;
  const data = value as Record<string, unknown>;
  const base = typeof data.url === "string" ? parseMailto(data.url) : null;
  if (typeof data.url === "string" && base === null) return null;
  const request: ComposeRequest = base ?? {
    to: [],
    cc: [],
    bcc: [],
    subject: "",
    body: "",
  };
  request.to = unique([...request.to, ...stringList(data.to)]);
  request.cc = unique([...request.cc, ...stringList(data.cc)]);
  request.bcc = unique([...request.bcc, ...stringList(data.bcc)]);
  if (request.subject === "" && typeof data.subject === "string") {
    request.subject = data.subject.replace(/[\r\n]+/g, " ").trim();
  }
  if (request.body === "" && typeof data.body === "string") {
    request.body = data.body.replace(/\r\n?/g, "\n");
  }
  if (data.attachmentsDropped === true) request.attachmentsDropped = true;
  return request;
}

/**
 * webcal: / webcals: の URL を、購読に使う https: の URL にする。
 * webcal: でなければ null。webcal は http の別名だが、今どきの配信元はほぼ https なので https にする。
 */
export function webcalToHttps(url: string): string | null {
  const trimmed = url.trim();
  if (trimmed.length > MAX_URL_LENGTH) return null;
  const match = /^webcals?:(?:\/\/)?(.+)$/i.exec(trimmed);
  if (!match) return null;
  try {
    const parsed = new URL(`https://${match[1]}`);
    return parsed.hostname === "" ? null : parsed.toString();
  } catch {
    return null;
  }
}
