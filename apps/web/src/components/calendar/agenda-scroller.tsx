"use client";

import { type ReactNode, useLayoutEffect, useRef } from "react";
import type { Temporal } from "temporal-polyfill";

/** いちばん下からこれ以内まで来たら、後ろの期間を足す (px)。 */
const NEAR_END_PX = 600;
/** いちばん上でさらに上へ引いた量がこれを超えたら、前の期間を足す (px)。 */
const PULL_PX = 24;

/**
 * 予定一覧のスクロールする枠。下の端に近づくと後ろの期間を、上の端でさらに上へ
 * スクロールしようとすると前の期間を足し (onExtend)、縦にスクロールし続けられるようにする。
 * 前に足したときは、見ていた位置がずれないようにスクロール位置を直す。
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
      el.scrollTop = el.scrollHeight - anchor.current;
      anchor.current = null;
    }
    if (nearEnd(el)) extend("after");
  }, [fromKey, toKey]);

  return (
    <div
      ref={ref}
      data-agenda-scroller=""
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
      onScroll={(event) => {
        if (nearEnd(event.currentTarget)) extend("after");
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
