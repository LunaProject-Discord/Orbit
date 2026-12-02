// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { newDraft } from "./compose";
import {
  keptComposeHandoff,
  offerComposeHandoff,
  takeComposeHandoff,
  withdrawComposeHandoff,
} from "./compose-handoff";

describe("作成画面の内容を新しいウィンドウへ渡す", () => {
  afterEach(() => {
    window.localStorage.clear();
    window.sessionStorage.clear();
  });

  const handoff = () => ({
    draft: { ...newDraft("account-1"), subject: "Re: 見積もり" },
    dirty: false,
    revision: null,
    savedAt: null,
  });

  it("渡した内容を、1 度だけ受け取れる", () => {
    const offered = handoff();
    const id = offered.draft.idempotencyKey;
    expect(offerComposeHandoff(offered, 1_000)).toBe(true);
    expect(takeComposeHandoff(id, 2_000)).toEqual(offered);
    expect(takeComposeHandoff(id, 2_000)).toBeNull();
  });

  it("受け取った内容は、読み込み直しに備えて控えておく", () => {
    const offered = {
      ...handoff(),
      revision: 3,
      savedAt: "2026-12-02T03:00:00Z",
    };
    const id = offered.draft.idempotencyKey;
    expect(keptComposeHandoff(id)).toBeNull();
    offerComposeHandoff(offered, 1_000);
    takeComposeHandoff(id, 1_500);
    expect(keptComposeHandoff(id)).toEqual(offered);
  });

  it("ほかの下書きの内容は受け取らない", () => {
    offerComposeHandoff(handoff(), 1_000);
    expect(takeComposeHandoff("another-draft", 1_500)).toBeNull();
  });

  it("取り下げた内容と、古くなった内容は受け取らない", () => {
    const withdrawn = handoff();
    offerComposeHandoff(withdrawn, 1_000);
    withdrawComposeHandoff(withdrawn.draft.idempotencyKey);
    expect(
      takeComposeHandoff(withdrawn.draft.idempotencyKey, 1_500),
    ).toBeNull();

    const stale = handoff();
    offerComposeHandoff(stale, 1_000);
    expect(takeComposeHandoff(stale.draft.idempotencyKey, 62_000)).toBeNull();
  });

  it("次に渡すときに、受け取られなかった古い内容を片付ける", () => {
    const stale = handoff();
    offerComposeHandoff(stale, 1_000);
    offerComposeHandoff(handoff(), 100_000);
    expect(window.localStorage.length).toBe(1);
  });

  it("壊れた内容は受け取らない", () => {
    window.localStorage.setItem("orbit.compose-handoff.v1.x", "{broken");
    expect(takeComposeHandoff("x")).toBeNull();
    window.localStorage.setItem(
      "orbit.compose-handoff.v1.y",
      JSON.stringify({
        at: Date.now(),
        dirty: false,
        draft: { idempotencyKey: "z" },
      }),
    );
    expect(takeComposeHandoff("y")).toBeNull();
  });
});
