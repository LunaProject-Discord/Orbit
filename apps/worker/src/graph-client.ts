import { describeFetchFailure } from "@orbit/core";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const REQUEST_TIMEOUT_MS = 60_000;
/** 添付ファイルの取得は本文を読み終えるまでが対象なので、長めに待つ。 */
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const MAX_RETRIES = 3;
const MAX_RETRY_WAIT_MS = 60_000;

export class GraphError extends Error {
  constructor(
    readonly status: number,
    /** ErrorItemNotFound など、Graph が返すエラーコード。取れなければ空文字。 */
    readonly code: string,
    message: string,
    /** 失敗した呼び出し ("GET /me/mailFolders/…/messages/delta" の形、クエリは含めない)。記録用。 */
    readonly request = "",
    /** Microsoft へ問い合わせるときに使う、応答の request-id。記録用。 */
    readonly requestId = "",
  ) {
    super(message || code || `HTTP ${status}`);
    this.name = "GraphError";
  }

  /** Microsoft 側の障害 (5xx)。こちらの呼び出し方を変えても直らず、時間をおくと直ることが多い。 */
  get serverFault() {
    return this.status >= 500;
  }

  /** 記録 (ログ) 用の説明。どの呼び出しが失敗したかを添える。画面には出さない。 */
  get detail() {
    const parts = [`HTTP ${this.status}`];
    if (this.code) parts.push(this.code);
    if (this.request) parts.push(this.request);
    if (this.requestId) parts.push(`request-id ${this.requestId}`);
    const summary = parts.join(", ");
    return this.message === `HTTP ${this.status}` || this.message === this.code
      ? summary
      : `${this.message} (${summary})`;
  }

  /** 対象が存在しない (消された、移動された)。 */
  get notFound() {
    return this.status === 404;
  }

  /**
   * 差分取得の続きが無効になった。最初から取り直す必要がある。
   * https://learn.microsoft.com/graph/delta-query-overview
   */
  get syncStateInvalid() {
    return (
      this.status === 410 ||
      /^(syncStateNotFound|resyncRequired)$/i.test(this.code)
    );
  }
}

/** JSON にせず、そのままの文字列で送る本文。 */
export type RawBody = { raw: string; contentType: string };

function isRawBody(body: unknown): body is RawBody {
  return (
    typeof body === "object" &&
    body !== null &&
    typeof (body as RawBody).raw === "string" &&
    typeof (body as RawBody).contentType === "string"
  );
}

export type GraphPage<T> = {
  value: T[];
  "@odata.nextLink"?: string;
  "@odata.deltaLink"?: string;
};

type Options = {
  /** アクセストークンを返す。force が true なら必ず取り直す。 */
  getToken: (force: boolean) => Promise<string>;
  fetchFn?: typeof fetch;
  /** 制限 (429) を受けたときに呼ばれる。呼び出し側が確認の間隔を延ばすのに使う。 */
  onThrottle?: () => void;
  /** 待ち時間の実装 (テストで差し替える)。 */
  sleep?: (ms: number) => Promise<void>;
  /**
   * 共有メールボックスのアドレス。渡すと、"/me/..." の呼び出しを
   * "/users/{アドレス}/..." に置き換え、ログインした本人ではなくそのメールボックスを読み書きする。
   */
  mailbox?: string | null;
  /**
   * 失敗の記録先。渡すと、やり直した応答 (429 / 5xx)、あきらめた失敗、接続の失敗を、
   * 呼び出し先と Microsoft の request-id を添えて 1 行ずつ残す。
   * 「無ければ無いでよい」確認で日常的に返る 404 / 410 は残さない。
   */
  log?: (message: string) => void;
};

/**
 * "/me/..." と "/me?..." の呼び出しを、共有メールボックスの "/users/{アドレス}/..." に置き換える。
 * mailbox が無いか、それ以外の形 (完全な URL、/subscriptions など) はそのまま。
 */
export function mailboxPath(path: string, mailbox: string | null): string {
  if (!mailbox) return path;
  const match = /^\/me(?=$|[/?])/.exec(path);
  if (!match) return path;
  return `/users/${encodeURIComponent(mailbox)}${path.slice(match[0].length)}`;
}

/** 記録用に、呼び出した先をクエリ (差分取得の続きの印など) を除いた形にする。 */
export function describeRequest(method: string, url: string): string {
  try {
    return `${method} ${new URL(url).pathname.replace(/^\/v1\.0/, "")}`;
  } catch {
    return method;
  }
}

/**
 * Microsoft Graph の呼び出し。トークンの付与、期限切れ時の取り直し、
 * 制限 (429) や一時的な障害 (502 / 503 / 504) の再試行をまとめて扱う。
 */
export class GraphClient {
  private readonly getToken: Options["getToken"];
  private readonly fetchFn: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly onThrottle: (() => void) | undefined;
  private readonly mailbox: string | null;
  private readonly log: ((message: string) => void) | undefined;

  constructor(options: Options) {
    this.log = options.log;
    this.onThrottle = options.onThrottle;
    this.mailbox = options.mailbox ?? null;
    this.getToken = options.getToken;
    this.fetchFn = options.fetchFn ?? fetch;
    this.sleep =
      options.sleep ??
      ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  }

  /** path は "/me/..." の形か、nextLink / deltaLink の完全な URL。 */
  get<T>(path: string, signal?: AbortSignal): Promise<T> {
    return this.request<T>("GET", path, undefined, signal);
  }

  /**
   * 書き込みを含む呼び出し。本文の無い応答 (202、204 など) では undefined を返す。
   * body に RawBody を渡すと、JSON にせずそのままの文字列で送る (MIME 形式の送信用)。
   */
  async request<T>(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const response = await this.send(
      method,
      path,
      body,
      signal,
      REQUEST_TIMEOUT_MS,
    );
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  /**
   * 応答の本文を解釈せずに、そのまま受け取る (添付ファイルの実体の取得用)。
   * 呼び出し側が本文を読み終えるか、cancel すること。
   */
  download(path: string, signal?: AbortSignal): Promise<Response> {
    return this.send("GET", path, undefined, signal, DOWNLOAD_TIMEOUT_MS);
  }

  private async send(
    method: "GET" | "POST" | "PATCH" | "DELETE",
    path: string,
    body: unknown,
    signal: AbortSignal | undefined,
    timeoutMs: number,
  ): Promise<Response> {
    const raw = isRawBody(body) ? body : null;
    const url = path.startsWith("https://")
      ? path
      : `${GRAPH_BASE}${mailboxPath(path, this.mailbox)}`;
    if (!url.startsWith(`${GRAPH_BASE}/`)) {
      // 保存しておいた続きの URL が書き換えられていても、トークンを外へ送らない。
      throw new Error("Microsoft Graph 以外の URL は呼び出せません。");
    }
    const target = describeRequest(method, url);
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const token = await this.getToken(false);
      const startedAt = Date.now();
      const response = await this.fetchFn(url, {
        method,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          // 不変 ID: フォルダを移動しても変わらない ID を返してもらう。
          Prefer: 'IdType="ImmutableId", odata.maxpagesize=100',
          ...(body === undefined
            ? {}
            : { "Content-Type": raw ? raw.contentType : "application/json" }),
        },
        ...(body === undefined
          ? {}
          : { body: raw ? raw.raw : JSON.stringify(body) }),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs),
      }).catch((error: unknown) => {
        // 止められた (アカウントの停止など) のでなければ、つながらなかった理由を残す。
        if (!signal?.aborted) {
          this.log?.(
            `Microsoft Graph に接続できませんでした: ${target}: ${describeFetchFailure(error)} (${Date.now() - startedAt} ミリ秒)`,
          );
        }
        throw error;
      });
      if (response.ok) return response;
      const requestId = response.headers.get("request-id") ?? "";
      if (response.status === 401 && !refreshed) {
        refreshed = true;
        await this.getToken(true);
        continue;
      }
      if (response.status === 429) this.onThrottle?.();
      const retryable = [429, 502, 503, 504].includes(response.status);
      if (retryable && attempt < MAX_RETRIES) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const wait =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? retryAfter * 1000
            : 2 ** attempt * 2_000;
        await response.body?.cancel().catch(() => {});
        const waitMs = Math.min(wait, MAX_RETRY_WAIT_MS);
        this.log?.(
          `Microsoft Graph が HTTP ${response.status} を返しました。${Math.round(waitMs / 1000)} 秒後にやり直します (${attempt + 1}/${MAX_RETRIES} 回目): ${target}${requestId ? `, request-id ${requestId}` : ""}`,
        );
        await this.sleep(waitMs);
        continue;
      }
      const failure = (await response.json().catch(() => ({}))) as {
        error?: { code?: string; message?: string };
      };
      const error = new GraphError(
        response.status,
        failure.error?.code ?? "",
        failure.error?.message ?? "",
        target,
        requestId,
      );
      if (response.status !== 404 && response.status !== 410) {
        this.log?.(`Microsoft Graph の呼び出しに失敗しました: ${error.detail}`);
      }
      throw error;
    }
  }
}
