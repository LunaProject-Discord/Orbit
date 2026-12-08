import { describe, expect, it } from "vitest";

import { buildSrcDoc } from "./message-view";

describe("buildSrcDoc の高さの指定", () => {
  // メール側が html, body { height: 100% !important } と書いていても、高さの指定を外せること。
  // 同じ強さのセレクターだと、後ろにあるメール側の指定が勝ち、枠を伸ばすたびに本文も伸びて
  // 中身が下へずれていく (2026-12-08、メールマガジンで起きた)。
  it("html と body の高さを、ID と同じ強さのセレクターで auto にする", () => {
    const doc = buildSrcDoc(
      "<style>html, body { height: 100% !important }</style><p>本文</p>",
    );
    expect(doc).toContain(
      "html:not(#_),html:not(#_)>body{height:auto!important}",
    );
    // アプリ側の指定は、メールの本文より前 (head) にある。
    expect(doc.indexOf("height:auto!important")).toBeLessThan(
      doc.indexOf("height: 100% !important"),
    );
  });
});
