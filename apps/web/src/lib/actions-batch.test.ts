// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import { createActionQueue } from "@/lib/actions";
import { ApiError, type MessageAction } from "@/lib/api";

describe("たまった既読・スターの操作をまとめて送る", () => {
  beforeEach(() => window.localStorage.clear());

  const read = (key: string, ids: string[], seen = true): MessageAction => ({
    idempotencyKey: key,
    messageIds: ids,
    action: "set_flags",
    seen,
  });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

  /** 最初の 1 件を送っている間、後続をためておけるようにする。 */
  function gate() {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => {
      open = resolve;
    });
    return { opened, open };
  }

  it("送っている間にたまった同じ内容の操作は、1 回にまとめて送る", async () => {
    const first = gate();
    const sent: MessageAction[] = [];
    const queue = createActionQueue(async (item) => {
      sent.push(item);
      if (sent.length === 1) await first.opened;
    });
    const done: string[] = [];
    queue.onSent((item) => done.push(item.idempotencyKey));
    queue.enqueue(read("1", ["a"]));
    queue.enqueue(read("2", ["b"]));
    queue.enqueue(read("3", ["c", "d"]));
    queue.enqueue(read("4", ["e"]));
    first.open();
    await tick();
    expect(sent.map((item) => item.messageIds)).toEqual([
      ["a"],
      ["b", "c", "d", "e"],
    ]);
    // まとめた分は新しい ID で送る (元の操作の ID を使い回さない)。
    expect(["2", "3", "4"]).not.toContain(sent[1]?.idempotencyKey);
    expect(sent[1]).toMatchObject({ action: "set_flags", seen: true });
    // 受け付けられたことは、元の操作ごとに知らせる。
    expect(done).toEqual(["1", "2", "3", "4"]);
    expect(queue.pending()).toHaveLength(0);
    queue.stop();
  });

  it("内容の違う操作はまとめず、同じメールへの操作は行った順に送る", async () => {
    const first = gate();
    const sent: MessageAction[] = [];
    const queue = createActionQueue(async (item) => {
      sent.push(item);
      if (sent.length === 1) await first.opened;
    });
    queue.enqueue(read("1", ["x"]));
    queue.enqueue(read("2", ["a"]));
    // a を未読に戻してから、もう一度既読にする。
    queue.enqueue(read("3", ["a"], false));
    queue.enqueue(read("4", ["a"]));
    queue.enqueue(read("5", ["b"]));
    queue.enqueue({ idempotencyKey: "6", messageIds: ["c"], action: "delete" });
    first.open();
    await tick();
    expect(
      sent.map((item) => [item.action, item.messageIds.join(",")]),
    ).toEqual([
      ["set_flags", "x"],
      // 4 は、間の 3 (a を未読に戻す) を追い越さない。
      ["set_flags", "a,b"],
      ["set_flags", "a"],
      ["set_flags", "a"],
      ["delete", "c"],
    ]);
    expect(sent[2]).toMatchObject({ seen: false });
    expect(sent[3]).toMatchObject({ seen: true });
    queue.stop();
  });

  it("1 回に送る対象は 100 通まで", async () => {
    const first = gate();
    const sent: MessageAction[] = [];
    const queue = createActionQueue(async (item) => {
      sent.push(item);
      if (sent.length === 1) await first.opened;
    });
    queue.enqueue(read("0", ["x"]));
    for (let i = 0; i < 150; i++) queue.enqueue(read(`k${i}`, [`m${i}`]));
    first.open();
    await tick();
    expect(sent.map((item) => item.messageIds.length)).toEqual([1, 100, 50]);
    queue.stop();
  });

  it("まとめて送って拒否されたら、1 件ずつ送り直して拒否された操作だけを知らせる", async () => {
    const first = gate();
    const sent: MessageAction[] = [];
    const queue = createActionQueue(async (item) => {
      sent.push(item);
      if (sent.length === 1) await first.opened;
      if (item.messageIds.includes("b")) {
        throw new ApiError(400, "invalid_action", null);
      }
    });
    const rejected: string[] = [];
    const done: string[] = [];
    queue.onRejected((item) => rejected.push(item.idempotencyKey));
    queue.onSent((item) => done.push(item.idempotencyKey));
    queue.enqueue(read("1", ["x"]));
    queue.enqueue(read("2", ["a"]));
    queue.enqueue(read("3", ["b"]));
    queue.enqueue(read("4", ["c"]));
    first.open();
    await tick();
    expect(sent.map((item) => item.messageIds.join(","))).toEqual([
      "x",
      "a,b,c",
      "a",
      "b",
      "c",
    ]);
    expect(rejected).toEqual(["3"]);
    expect(done).toEqual(["1", "2", "4"]);
    expect(queue.pending()).toHaveLength(0);
    queue.stop();
  });
});
