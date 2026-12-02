"use client";

import { type CSSProperties, useMemo } from "react";
import { findLinks } from "@/lib/linkify";

/**
 * テキストのメールの本文。URL とメールアドレスはリンクにする (lib/linkify.ts)。
 * リンクのクリックは、ブラウザーでは新しいタブ (mailto はメールソフト) で開き、
 * アプリの中では画面全体のリンクの受け取り (lib/external-links.ts) が既定のブラウザーへ渡す。
 */
export function PlainTextBody({
  text,
  style,
  links = true,
}: {
  text: string;
  style?: CSSProperties;
  /** false のときは、リンクにせず文字のまま出す (迷惑メールのリンクを無効にしているときなど)。 */
  links?: boolean;
}) {
  const parts = useMemo(
    () => (links ? findLinks(text) : [{ kind: "text" as const, text }]),
    [text, links],
  );
  return (
    <p className="whitespace-pre-wrap break-words" style={style}>
      {parts.map((part, index) =>
        part.kind === "text" ? (
          part.text
        ) : (
          <a
            // 同じ本文の中で順番は変わらないので、位置を key にしてよい。
            // biome-ignore lint/suspicious/noArrayIndexKey: 位置で区別する
            key={index}
            href={part.href}
            target={part.href.startsWith("mailto:") ? undefined : "_blank"}
            rel="noopener noreferrer"
            className="text-primary underline underline-offset-2"
          >
            {part.text}
          </a>
        ),
      )}
    </p>
  );
}
