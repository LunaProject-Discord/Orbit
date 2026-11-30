import {
  type EventHighlightTerms,
  eventNotesText,
} from "@orbit/core/event-search";
import { findFolded } from "@/lib/search-fold";

/** 抜粋で、見つかった語の前に付ける文字数と全体の長さ (Mail の本文の抜粋と同じ)。 */
const EXCERPT_BEFORE = 30;
const EXCERPT_LENGTH = 160;

/**
 * 検索結果に出すメモの抜粋。メモで探した語 (演算子の無い語か notes: の語) のうち最初のものが、
 * タイトルにも場所にも (目立たせて) 出ておらず、メモにあるときだけ、その前後を返す。
 * 決まりは Mail の本文の抜粋 (apps/api/src/routes/search.ts の searchExcerpt) と同じ:
 * 語の前 30 文字から全体 160 文字、空白はまとめ、先頭を切ったら「…」を付ける。
 */
export function notesExcerpt(
  terms: EventHighlightTerms,
  event: {
    summary: string | null;
    location: string | null;
    description: string | null;
  },
): string | null {
  const term = terms.notes[0];
  if (term === undefined) return null;
  if (
    (terms.title.includes(term) && findFolded(event.summary ?? "", term)) ||
    (terms.location.includes(term) && findFolded(event.location ?? "", term))
  ) {
    return null;
  }
  const notes = eventNotesText(event.description);
  const found = findFolded(notes, term);
  if (!found) return null;
  const start = Math.max(0, found.start - EXCERPT_BEFORE);
  const text = notes
    .slice(start, start + EXCERPT_LENGTH)
    .replace(/\s+/g, " ")
    .trim();
  return `${start > 0 ? "…" : ""}${text}`;
}
