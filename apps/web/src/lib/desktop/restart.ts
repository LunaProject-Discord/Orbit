/**
 * 更新のための再起動の前の準備 (デスクトップ版のみ)。
 *
 * アプリ本体や画面の更新で再起動するとき、アプリ側 (apps/desktop/src-tauri/src/session.rs) は
 * 全部の画面へ BEFORE_RESTART_EVENT を送る。画面は、登録された準備 (書きかけの下書きの保存など) を
 * 済ませてから restart_prepared でいま開いている画面のパスを返す。アプリ側はそれを書き残し、
 * 起動し直したら同じウィンドウで同じ画面を開く。
 */

import { invokeDesktop, listenDesktop } from "./app";

/** 再起動の前にアプリ側から届く (session.rs の BEFORE_RESTART_EVENT と合わせる)。 */
export const BEFORE_RESTART_EVENT = "desktop://before-restart";

/**
 * 準備にかけてよい時間。アプリ側はこれより長く (5 秒) 待つので、遅い保存は打ち切って先に返事をする
 * (打ち切った下書きも、この端末に置いた控えから次の起動で保存し直す)。
 */
export const PREPARE_TIMEOUT_MS = 3_500;

type RestartTask = () => void | Promise<void>;

const tasks = new Set<RestartTask>();

/**
 * 再起動の前に行う準備を登録する。戻り値の関数で解除する。
 * 準備は時間内に終わらなくても再起動は進むので、失っては困るものは先に同期的に控えを置く。
 */
export function onBeforeRestart(task: RestartTask): () => void {
  tasks.add(task);
  return () => {
    tasks.delete(task);
  };
}

/** 登録された準備をすべて行う。失敗しても、時間を過ぎても、そこで切り上げて解決する。 */
export async function runRestartTasks(
  timeoutMs: number = PREPARE_TIMEOUT_MS,
): Promise<void> {
  const running = [...tasks].map(async (task) => {
    try {
      await task();
    } catch {
      // 1 つが失敗しても、ほかの準備と再起動は進める。
    }
  });
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    Promise.all(running),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
    }),
  ]);
  clearTimeout(timer);
}

/** いま開いている画面のパス (? 以降を含む)。起動し直したら、このパスを開く。 */
export function currentAppPath(
  location: Pick<Location, "pathname" | "search">,
): string {
  return `${location.pathname}${location.search}`;
}

/**
 * アプリ側からの「再起動する」を受け取り、準備を済ませて返事をする。DesktopBoot が 1 度だけ呼ぶ。
 * 戻り値の関数で止める。
 */
export function startRestartPreparation(win: Window = window): () => void {
  let preparing = false;
  return listenDesktop<unknown>(BEFORE_RESTART_EVENT, () => {
    if (preparing) return;
    preparing = true;
    void (async () => {
      try {
        await runRestartTasks();
      } finally {
        preparing = false;
        await invokeDesktop("restart_prepared", {
          path: currentAppPath(win.location),
        });
      }
    })();
  });
}
