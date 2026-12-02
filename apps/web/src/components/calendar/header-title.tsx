"use client";

import { cn } from "cn";
import { useEffect, useLayoutEffect, useRef, useState } from "react";

/** 文字が入れ替わる動きの時間 (ms)。globals.css の orbit-title-* と合わせる。 */
const ROLL_MS = 200;

/**
 * 上の帯の見出しの文字。roll が true の間に text が変わると、上下にずらしながら入れ替える
 * (order が大きくなったら下から上へ、小さくなったら上から下へ。予定一覧をスクロールして
 * 見ている月が変わったとき)。roll が false なら、すぐ入れ替える。
 */
export function RollingText({
  text,
  order,
  roll,
}: {
  text: string;
  /** 前後を比べる値 (「2026-12」など)。 */
  order: string;
  roll: boolean;
}) {
  const [shown, setShown] = useState({ text, order });
  const [leaving, setLeaving] = useState<{
    text: string;
    direction: "up" | "down";
  } | null>(null);
  // 描いている途中に前の値と比べて入れ替える (effect だと、新しい文字が一瞬そのまま出る)。
  if (shown.text !== text || shown.order !== order) {
    // order が空 (まだ月が決まっていない) のときは、動かさずに入れ替える。
    if (
      roll &&
      shown.text !== text &&
      shown.order !== order &&
      shown.order !== "" &&
      order !== ""
    ) {
      setLeaving({
        text: shown.text,
        direction: order > shown.order ? "up" : "down",
      });
    } else if (leaving) {
      setLeaving(null);
    }
    setShown({ text, order });
  }
  useEffect(() => {
    if (!leaving) return;
    const timer = setTimeout(() => setLeaving(null), ROLL_MS);
    return () => clearTimeout(timer);
  }, [leaving]);
  if (!leaving) return <span className="block truncate">{text}</span>;
  return (
    <span className="relative block overflow-hidden">
      <span
        aria-hidden="true"
        data-roll="out"
        data-direction={leaving.direction}
        className="absolute inset-0 block truncate"
      >
        {leaving.text}
      </span>
      <span
        // 文字ごとに作り直して、動きを最初から始める。
        key={text}
        data-roll="in"
        data-direction={leaving.direction}
        className="block truncate"
      >
        {text}
      </span>
    </span>
  );
}

/**
 * 週の表示の見出し。1 行に収まれば「2026年第49週 (11月〜12月)」、収まらなければ 2 行に分け、
 * 月はかっこを外して小さく薄い文字で下に出す。
 */
export function WeekTitle({
  week,
  months,
  className,
}: {
  week: string;
  months: string;
  className?: string;
}) {
  const ref = useRef<HTMLHeadingElement>(null);
  const measureRef = useRef<HTMLSpanElement>(null);
  const [twoLines, setTwoLines] = useState(false);
  const single = `${week} (${months})`;
  // biome-ignore lint/correctness/useExhaustiveDependencies: 文字が変わったら測り直す
  useLayoutEffect(() => {
    const element = ref.current;
    const measure = measureRef.current;
    if (!element || !measure) return;
    const update = () =>
      setTwoLines(measure.offsetWidth > element.clientWidth + 0.5);
    update();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [single]);
  return (
    <h1
      ref={ref}
      aria-label={single}
      // 検索欄の余裕を測るとき、伸びた枠ではなく文字の右端で見る (components/search-field.tsx)。
      data-search-fill=""
      className={cn("relative min-w-0 flex-1 font-semibold text-lg", className)}
    >
      {/* 1 行にしたときの幅を測るための、見えない写し。 */}
      <span
        ref={measureRef}
        aria-hidden="true"
        className="invisible pointer-events-none absolute top-0 left-0 whitespace-nowrap"
      >
        {single}
      </span>
      {twoLines ? (
        <>
          <span className="block truncate leading-5">{week}</span>
          <span className="block truncate font-normal text-muted-foreground text-xs leading-4">
            {months}
          </span>
        </>
      ) : (
        <span className="block truncate">{single}</span>
      )}
    </h1>
  );
}
