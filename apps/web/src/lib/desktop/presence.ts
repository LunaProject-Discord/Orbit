import { reportDesktopPresence } from "@/lib/api";
import {
  desktopWindowLabel,
  invokeDesktop,
  isDesktopApp,
} from "@/lib/desktop/app";

/**
 * デスクトップ版を使っている間はスマホへ通知を送らないために、パソコンで操作があったことを
 * サーバーへ知らせる (@orbit/core の desktop-presence.ts、POST /v1/presence/desktop)。
 *
 * - パソコンで最後に操作してからの秒数は、アプリ本体 (apps/desktop の idle.rs) が OS から読む。
 *   Orbit の外 (ほかのアプリ) での操作も数える。読めるときは、いつもあるメールのウィンドウ
 *   (メイン、隠れていても動いている) だけが知らせる。
 * - 読めないとき (Linux、古いアプリ) は、それぞれのウィンドウが自分の中での操作から決める。
 * - 操作が無い間は何も送らない。サーバーは最後に知らされた時刻から、設定の分数がたてば
 *   スマホにも送る。
 */

/** OS の値を確かめる間隔。 */
export const PRESENCE_TICK_MS = 15_000;
/** 操作が続いている間に知らせる間隔 (止める時間の最短 1 分より十分短くする)。 */
export const PRESENCE_SEND_MS = 30_000;
/** この秒数より前の操作は「いま使っている」とみなさない (前の知らせで伝え済み)。 */
const ACTIVE_WITHIN_SECONDS = PRESENCE_SEND_MS / 1000 + PRESENCE_TICK_MS / 1000;

/** 画面の中の操作として数えるイベント。 */
const INPUT_EVENTS = [
  "pointerdown",
  "pointermove",
  "keydown",
  "wheel",
  "touchstart",
] as const;

export type PresenceDeps = {
  /** OS から読んだ最後の操作からの秒数。読めなければ null。 */
  systemIdleSeconds: () => Promise<number | null>;
  /** このウィンドウが知らせる役か (OS の値が読めるとき)。 */
  isMainWindow: () => boolean;
  send: (idleSeconds: number) => Promise<void>;
  now: () => number;
  target: Pick<Window, "addEventListener" | "removeEventListener">;
  setInterval: (callback: () => void, ms: number) => unknown;
  clearInterval: (handle: unknown) => void;
};

function defaultDeps(): PresenceDeps {
  return {
    systemIdleSeconds: async () => {
      const value = await invokeDesktop<number | null>("system_idle_seconds");
      return typeof value === "number" && Number.isFinite(value) && value >= 0
        ? value
        : null;
    },
    isMainWindow: () => {
      const label = desktopWindowLabel();
      return label === null || label === "main";
    },
    send: reportDesktopPresence,
    now: Date.now,
    target:
      typeof window === "undefined"
        ? { addEventListener: () => {}, removeEventListener: () => {} }
        : window,
    setInterval: (callback, ms) => window.setInterval(callback, ms),
    clearInterval: (handle) => window.clearInterval(handle as number),
  };
}

/** 知らせを始める。デスクトップ版でなければ何もしない。戻り値の関数で止める。 */
export function startDesktopPresence(deps?: Partial<PresenceDeps>): () => void {
  if (!deps && !isDesktopApp()) return () => {};
  const d: PresenceDeps = { ...defaultDeps(), ...deps };
  let lastInput = 0;
  let lastSent = Number.NEGATIVE_INFINITY;
  let sending = false;
  let stopped = false;

  const tick = async () => {
    if (sending || stopped) return;
    sending = true;
    try {
      const now = d.now();
      if (now - lastSent < PRESENCE_SEND_MS) return;
      const system = await d.systemIdleSeconds().catch(() => null);
      let idle: number | null;
      if (system !== null) {
        // OS の値はどのウィンドウでも同じなので、メインだけが知らせる。
        if (!d.isMainWindow()) return;
        idle = system;
      } else {
        idle = lastInput > 0 ? Math.max(0, (now - lastInput) / 1000) : null;
      }
      if (idle === null || idle > ACTIVE_WITHIN_SECONDS || stopped) return;
      // 送れなかったとき (古いサーバー、オフラインなど) も、次は間を空けて送り直す。
      lastSent = now;
      await d.send(idle);
    } catch {
      // 送れなくても、画面の操作は続けられる。
    } finally {
      sending = false;
    }
  };

  const onInput = () => {
    const first = lastInput === 0 || d.now() - lastInput > PRESENCE_TICK_MS;
    lastInput = d.now();
    // しばらく操作が無かったあとの最初の操作は、すぐ知らせる。
    if (first) void tick();
  };
  for (const name of INPUT_EVENTS) {
    d.target.addEventListener(name, onInput, { passive: true, capture: true });
  }
  const timer = d.setInterval(() => void tick(), PRESENCE_TICK_MS);
  void tick();
  return () => {
    stopped = true;
    d.clearInterval(timer);
    for (const name of INPUT_EVENTS) {
      d.target.removeEventListener(name, onInput, { capture: true });
    }
  };
}
