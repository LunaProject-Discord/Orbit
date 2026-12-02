import { ApiError, apiFetch, getToken } from "@/lib/api";

export type ServerEvent = { event: string; data: string };

/** SSE のテキストを 1 イベントずつに分ける。未完の残りは rest で返す。 */
export function parseSseChunk(buffer: string): {
  events: ServerEvent[];
  rest: string;
} {
  const events: ServerEvent[] = [];
  const blocks = buffer.replace(/\r\n/g, "\n").split("\n\n");
  const rest = blocks.pop() ?? "";
  for (const block of blocks) {
    let event = "message";
    const data: string[] = [];
    for (const line of block.split("\n")) {
      if (line.startsWith("event:")) event = line.slice(6).trim();
      else if (line.startsWith("data:")) data.push(line.slice(5).trimStart());
    }
    events.push({ event, data: data.join("\n") });
  }
  return { events, rest };
}

const MIN_DELAY = 1_000;
const MAX_DELAY = 60_000;
/**
 * サーバーは 25 秒ごとに空のイベント (ping) を送る。これより長く何も届かなければ、接続は
 * 切れたものとして繋ぎ直す (スリープからの復帰やネットワークの切り替えのあとは、切れたことが
 * 端末に伝わらず、読み取りが止まったままになることがある)。
 */
export const STALE_MS = 60_000;
/** 画面に戻ってきたときは、ping の間隔を少し超えただけで繋ぎ直す (すぐ最新にしたい)。 */
export const STALE_ON_RETURN_MS = 40_000;
const WATCH_INTERVAL = 10_000;

/**
 * GET /v1/events に接続し、イベントを受けるたびに onEvent を呼ぶ。
 * EventSource は Authorization ヘッダーを付けられないので fetch のストリームで読む。
 * 切れたら間隔を広げながら繋ぎ直す。ネットワークが戻ったときと、画面に戻ってきたとき
 * (タブやウィンドウを表に出した、アプリを開き直した) は、待たずにすぐ繋ぎ直す。
 * 繋ぎ直すとサーバーが ready を送るので、切れていた間の変更は呼び出し側が取り直す。
 * 戻り値の関数で停止する。
 */
export function subscribeEvents(
  onEvent: (event: ServerEvent) => void,
  options: {
    /** 端末ごとの ID。サーバーが、接続している端末を数えるのに使う。 */
    deviceId?: string;
    /** 接続できた、または切れたときに呼ぶ。 */
    onState?: (connected: boolean) => void;
  } = {},
): () => void {
  const controller = new AbortController();
  let delay = MIN_DELAY;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /** いまの接続。読み取りが止まったら、これを止めて繋ぎ直す。 */
  let attempt: AbortController | null = null;
  /** いまの接続で最後に何かが届いた時刻。接続していなければ null。 */
  let lastSeen: number | null = null;
  /** 次の接続は待たずに始める。 */
  let immediate = false;

  let wake: (() => void) | null = null;
  const wait = (ms: number) =>
    new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, ms);
    });
  /** 何も届かない時間が limit を超えていたら、いまの接続を止めて繋ぎ直す。 */
  const dropIfStale = (limit: number) => {
    if (lastSeen === null || Date.now() - lastSeen < limit) return;
    lastSeen = null;
    immediate = true;
    attempt?.abort();
  };
  /** すぐ繋がるはずの合図。待っていれば打ち切り、止まった接続は繋ぎ直す。 */
  const onReturn = () => {
    delay = MIN_DELAY;
    wake?.();
    dropIfStale(STALE_ON_RETURN_MS);
  };
  const onVisible = () => {
    if (document.visibilityState === "visible") onReturn();
  };
  window.addEventListener("online", onReturn);
  window.addEventListener("focus", onReturn);
  window.addEventListener("pageshow", onReturn);
  document.addEventListener("visibilitychange", onVisible);
  const watch = setInterval(() => dropIfStale(STALE_MS), WATCH_INTERVAL);

  const run = async () => {
    while (!controller.signal.aborted) {
      if (!getToken()) return;
      const current = new AbortController();
      const abort = () => current.abort();
      controller.signal.addEventListener("abort", abort, { once: true });
      attempt = current;
      // 接続の途中で止まったものも、同じ時間で打ち切る。
      lastSeen = Date.now();
      try {
        const response = await apiFetch(
          options.deviceId
            ? `/v1/events?device=${options.deviceId}`
            : "/v1/events",
          { signal: current.signal },
        );
        const reader = response.body?.getReader();
        if (!reader) throw new Error("stream unavailable");
        options.onState?.(true);
        lastSeen = Date.now();
        const decoder = new TextDecoder();
        let buffer = "";
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          lastSeen = Date.now();
          buffer += decoder.decode(value, { stream: true });
          const parsed = parseSseChunk(buffer);
          buffer = parsed.rest;
          for (const event of parsed.events) {
            // 何か届けば接続は生きているので、再接続の間隔を戻す。
            delay = MIN_DELAY;
            if (event.event !== "ping") onEvent(event);
          }
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        // セッション切れは再接続しても直らない (ログイン画面へ移る)。
        if (error instanceof ApiError && error.status === 401) return;
      } finally {
        controller.signal.removeEventListener("abort", abort);
        attempt = null;
        lastSeen = null;
      }
      if (controller.signal.aborted) return;
      // 止まった接続を繋ぎ直すときは、切れたことにはせず、待たずに始める。
      if (immediate) {
        immediate = false;
        continue;
      }
      options.onState?.(false);
      await wait(delay + Math.random() * 500);
      wake = null;
      delay = Math.min(delay * 2, MAX_DELAY);
    }
  };
  void run();

  return () => {
    controller.abort();
    if (timer) clearTimeout(timer);
    clearInterval(watch);
    window.removeEventListener("online", onReturn);
    window.removeEventListener("focus", onReturn);
    window.removeEventListener("pageshow", onReturn);
    document.removeEventListener("visibilitychange", onVisible);
  };
}
