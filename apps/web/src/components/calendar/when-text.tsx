import type { WhenPart } from "@/lib/calendar/dates";

/** 日時の文字列。「今日」「明日」などの言葉の部分だけ灰色にする。 */
export function WhenText({ parts }: { parts: readonly WhenPart[] }) {
  return parts.map((part, index) =>
    part.word ? (
      // biome-ignore lint/suspicious/noArrayIndexKey: 並びは変わらない
      <span key={index} className="text-muted-foreground">
        {part.text}
      </span>
    ) : (
      part.text
    ),
  );
}
