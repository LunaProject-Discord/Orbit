/**
 * worker が定期的に取得する一覧 (フィルタリングリスト、なりすましの判定に使う組織の一覧) の、
 * 取得の共通部分。前回の ETag / Last-Modified があれば、変わったときだけ受け取る。
 */

export type ListFetchResult =
  | {
      status: "ok";
      content: string;
      etag: string | null;
      lastModified: string | null;
    }
  | { status: "not_modified" }
  | { status: "error"; message: string };

export type ListFetchOptions = {
  /** 前回の取得のときの値。内容を持っていなければ null (条件を付けずに取り直す)。 */
  validators: { etag: string | null; lastModified: string | null } | null;
  accept: string;
  userAgent: string;
  /** 取得する大きさの上限。 */
  maxBytes: number;
  /** 取得を待つ長さ。 */
  timeoutMs: number;
  /** 大きすぎたときの文。 */
  tooLargeMessage: string;
  fetchImpl: typeof fetch;
};

/** 一覧を 1 つ取得する。失敗しても例外は投げず、理由を返す。 */
export async function fetchListText(
  url: string,
  {
    validators,
    accept,
    userAgent,
    maxBytes,
    timeoutMs,
    tooLargeMessage,
    fetchImpl,
  }: ListFetchOptions,
): Promise<ListFetchResult> {
  const headers: Record<string, string> = { accept, "user-agent": userAgent };
  if (validators?.etag) headers["if-none-match"] = validators.etag;
  if (validators?.lastModified) {
    headers["if-modified-since"] = validators.lastModified;
  }
  let response: Response;
  try {
    response = await fetchImpl(url, {
      headers,
      redirect: "follow",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return { status: "error", message: "接続できませんでした。" };
  }
  try {
    if (response.status === 304) {
      await response.body?.cancel();
      return { status: "not_modified" };
    }
    if (!response.ok) {
      await response.body?.cancel();
      return {
        status: "error",
        message: `取得できませんでした (HTTP ${response.status})。`,
      };
    }
    const tooLarge = { status: "error", message: tooLargeMessage } as const;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > maxBytes) {
      await response.body?.cancel();
      return tooLarge;
    }
    const reader = response.body?.getReader();
    if (!reader) return { status: "error", message: "応答が空でした。" };
    const chunks: Uint8Array[] = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return tooLarge;
      }
      chunks.push(value);
    }
    return {
      status: "ok",
      content: new TextDecoder().decode(Buffer.concat(chunks)),
      etag: response.headers.get("etag"),
      lastModified: response.headers.get("last-modified"),
    };
  } catch {
    return { status: "error", message: "受信の途中で接続が切れました。" };
  }
}
