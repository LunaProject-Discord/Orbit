"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Temporal } from "temporal-polyfill";

/** いちばん下からこれ以内まで来たら、後ろの期間を足す (px)。 */
const NEAR_END_PX = 600;
/** いちばん上からこれ以内まで来たら、前の期間を足す (px)。 */
const NEAR_START_PX = 600;
/** いちばん上でさらに上へ引いた量がこれを超えたら、前の期間を足す (px)。 */
const PULL_PX = 24;

/**
 * 予定一覧のスクロールする枠。下の端に近づくと後ろの期間を、上の端に近づくと前の期間を
 * 足し (onExtend)、どちらへも縦にスクロールし続けられるようにする。前に足したときは、
 * 見ていた位置がずれないようにスクロール位置を合わせる (開いた直後も、上に前の期間を足して
 * 最初の日の位置から見せる)。
 */
export function AgendaScroller({
  from,
  to,
  canExtend,
  onExtend,
  children,
}: {
  from: Temporal.PlainDate;
  to: Temporal.PlainDate;
  /** まだ足せるか (足せる数には上限がある)。 */
  canExtend: { before: boolean; after: boolean };
  onExtend: (side: "before" | "after") => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  /** 前に足すのを頼んだときの、下の端からの距離。足し終えたら同じ距離に戻す。 */
  const anchor = useRef<number | null>(null);
  /** 足すのを頼んで、まだ期間が変わっていない。 */
  const waiting = useRef(false);
  const pull = useRef<{ y: number } | null>(null);
  const latest = useRef({ onExtend, canExtend });
  latest.current = { onExtend, canExtend };

  const nearEnd = (el: HTMLElement) =>
    el.scrollHeight - el.scrollTop - el.clientHeight < NEAR_END_PX;
  const nearStart = (el: HTMLElement) => el.scrollTop < NEAR_START_PX;

  const extend = (side: "before" | "after") => {
    const el = ref.current;
    if (!el || waiting.current || !latest.current.canExtend[side]) return;
    waiting.current = true;
    anchor.current = side === "before" ? el.scrollHeight - el.scrollTop : null;
    latest.current.onExtend(side);
  };

  const fromKey = from.toString();
  const toKey = to.toString();
  // 期間が変わったら位置を直し、まだ下の端が近ければ (予定が少ないなど) 続けて足す。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 期間が変わったときだけ動かす
  useLayoutEffect(() => {
    const el = ref.current;
    waiting.current = false;
    if (!el) return;
    if (anchor.current !== null) {
      // ブラウザーのスクロールの固定 (overflow-anchor) が効いていれば、位置はもう合っている。
      // 合っていないときだけ直す (直すと慣性のスクロールが止まる端末がある)。
      const expected = el.scrollHeight - anchor.current;
      if (Math.abs(el.scrollTop - expected) > 1) el.scrollTop = expected;
      anchor.current = null;
    }
    // 端に近ければ、先に足しておく (端で止まってから足すと引っかかって見える)。
    if (nearEnd(el)) extend("after");
    else if (nearStart(el)) extend("before");
  }, [fromKey, toKey]);

  return (
    <div
      ref={ref}
      data-agenda-scroller=""
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      onScroll={(event) => {
        if (nearEnd(event.currentTarget)) extend("after");
        else if (nearStart(event.currentTarget)) extend("before");
      }}
      onWheel={(event) => {
        if (event.deltaY < 0 && event.currentTarget.scrollTop <= 0) {
          extend("before");
        }
      }}
      onTouchStart={(event) => {
        const touch = event.touches[0];
        pull.current =
          touch && event.currentTarget.scrollTop <= 0
            ? { y: touch.clientY }
            : null;
      }}
      onTouchMove={(event) => {
        const touch = event.touches[0];
        if (!pull.current || !touch) return;
        if (touch.clientY - pull.current.y > PULL_PX) {
          pull.current = null;
          extend("before");
        }
      }}
      onTouchEnd={() => {
        pull.current = null;
      }}
    >
      {children}
    </div>
  );
}
