import { flushSync } from "react-dom";

/**
 * 画面の切り替えの動き (View Transitions API)。動きの種類は html の data-transition に入れ、
 * globals.css の「画面の切り替えの動き」がそれを見て動かし方を決める。
 *
 * - "next" / "prev": 次・前の期間へ (中身を横にずらしながら入れ替える)
 * - "up" / "down": 縦にずらして移る表示 (スマホの月) で次・前の期間へ (中身を上・下へずらす)
 * - "swap": 表示の種類を変える (少し縮めながら入れ替える)
 * - "sidebar": サイドバーを開く・閉じる (サイドバーは横から出入りし、右側は広がる・縮む)
 *
 * detail を渡すと html の data-transition-detail に入れる (サイドバーを開くか閉じるか: "open" / "close")。
 * 画面を新しい状態に変えたあとは、html に data-transition-phase="new" を付ける (新しい状態の
 * 要素を、切り替えの間だけ CSS で動かすときの目印。Calendar の右側の幅の動きが使う)。
 *
 * API の無いブラウザー (古い WebView など)、動きを減らす設定 (OS の設定、設定画面の「動き」)
 * のときは、そのまま切り替える。
 */
export type TransitionKind =
  | "next"
  | "prev"
  | "up"
  | "down"
  | "swap"
  | "sidebar";

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => void) => {
    finished: Promise<void>;
  };
};

function motionOff(): boolean {
  return (
    document.documentElement.dataset.motion === "off" ||
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function withTransition(
  kind: TransitionKind,
  update: () => void,
  detail?: string,
) {
  if (typeof document === "undefined") {
    update();
    return;
  }
  const doc = document as ViewTransitionDocument;
  if (!doc.startViewTransition || motionOff()) {
    update();
    return;
  }
  const root = document.documentElement;
  root.dataset.transition = kind;
  // 画面の 1 点の長さ。動きの途中の大きさを点の倍数に丸めるのに使う (globals.css)。
  root.style.setProperty(
    "--device-px",
    `${1 / (window.devicePixelRatio || 1)}px`,
  );
  if (detail) root.dataset.transitionDetail = detail;
  else delete root.dataset.transitionDetail;
  try {
    delete root.dataset.transitionPhase;
    const transition = doc.startViewTransition(() => {
      flushSync(update);
      root.dataset.transitionPhase = "new";
    });
    transition.finished.finally(() => {
      if (root.dataset.transition === kind) {
        delete root.dataset.transition;
        delete root.dataset.transitionDetail;
        delete root.dataset.transitionPhase;
      }
    });
  } catch {
    delete root.dataset.transition;
    delete root.dataset.transitionDetail;
    delete root.dataset.transitionPhase;
    update();
  }
}
