import type { MailboxOperation } from "@orbit/core";
import type { ImapFlow } from "imapflow";
import { describe, expect, it } from "vitest";
import { type GraphClient, GraphError } from "./graph-client.js";
import {
  applyGraphMailboxOperation,
  applyImapMailboxOperation,
} from "./mailbox-operations.js";

const create: MailboxOperation = {
  kind: "mailbox_create",
  payload: {
    name: "請求書",
    parentPath: "案件",
    path: "案件/請求書",
    targets: [],
  },
};
const rename: MailboxOperation = {
  kind: "mailbox_rename",
  payload: {
    mailboxId: "m1",
    path: "案件",
    newPath: "仕事",
    name: "仕事",
    delimiter: "/",
    targets: [],
  },
};
const remove: MailboxOperation = {
  kind: "mailbox_delete",
  payload: { mailboxId: "m1", path: "案件", name: "案件", targets: [] },
};

function imap(selected: string | false, fail?: Error) {
  const calls: string[] = [];
  const record =
    (name: string) =>
    async (...args: unknown[]) => {
      calls.push(`${name} ${args.join(" → ")}`.trim());
      if (fail && name !== "close") throw fail;
    };
  const client = {
    mailbox: selected === false ? false : { path: selected },
    mailboxCreate: record("create"),
    mailboxRename: record("rename"),
    mailboxDelete: record("delete"),
    mailboxClose: record("close"),
  } as unknown as ImapFlow;
  return { client, calls };
}

describe("applyImapMailboxOperation", () => {
  it("作成、名前の変更、削除をパスで行う", async () => {
    const { client, calls } = imap("INBOX");
    for (const operation of [create, rename, remove]) {
      expect(await applyImapMailboxOperation(client, operation)).toEqual({
        ok: true,
      });
    }
    expect(calls).toEqual([
      "create 案件/請求書",
      "rename 案件 → 仕事",
      "delete 案件",
    ]);
  });

  it("対象を選択中なら、先に閉じる", async () => {
    const { client, calls } = imap("案件");
    await applyImapMailboxOperation(client, remove);
    expect(calls).toEqual(["close", "delete 案件"]);
  });

  it("サーバーに拒否されたら失敗として返し、接続の問題は投げる", async () => {
    const rejected = Object.assign(new Error("Command failed"), {
      responseStatus: "NO",
      responseText: "Mailbox already exists",
    });
    expect(
      await applyImapMailboxOperation(imap(false, rejected).client, rename),
    ).toEqual({ ok: false, reason: "Mailbox already exists" });
    await expect(
      applyImapMailboxOperation(
        imap(false, new Error("closed")).client,
        rename,
      ),
    ).rejects.toThrow("closed");
  });
});

function graph(fail?: Error) {
  const calls: unknown[][] = [];
  const client = {
    request: async (method: string, path: string, body?: unknown) => {
      calls.push(body === undefined ? [method, path] : [method, path, body]);
      if (fail) throw fail;
    },
  } as unknown as GraphClient;
  return { client, calls };
}

describe("applyGraphMailboxOperation", () => {
  it("親フォルダの下に作り、ID を指して名前の変更と削除を行う", async () => {
    const { client, calls } = graph();
    for (const operation of [create, rename, remove]) {
      expect(await applyGraphMailboxOperation(client, operation)).toEqual({
        ok: true,
      });
    }
    expect(calls).toEqual([
      [
        "POST",
        `/me/mailFolders/${encodeURIComponent("案件")}/childFolders`,
        { displayName: "請求書" },
      ],
      [
        "PATCH",
        `/me/mailFolders/${encodeURIComponent("案件")}`,
        { displayName: "仕事" },
      ],
      ["DELETE", `/me/mailFolders/${encodeURIComponent("案件")}`],
    ]);
  });

  it("最上位に作るときは mailFolders へ送る", async () => {
    const { client, calls } = graph();
    await applyGraphMailboxOperation(client, {
      kind: "mailbox_create",
      payload: { name: "新規", parentPath: null, path: "新規", targets: [] },
    });
    expect(calls).toEqual([
      ["POST", "/me/mailFolders", { displayName: "新規" }],
    ]);
  });

  it("すでに無いフォルダの削除は成功、拒否は失敗、制限はやり直しにする", async () => {
    const gone = new GraphError(404, "ErrorItemNotFound", "not found");
    expect(
      await applyGraphMailboxOperation(graph(gone).client, remove),
    ).toEqual({ ok: true });
    const exists = new GraphError(409, "ErrorFolderExists", "exists");
    expect(
      await applyGraphMailboxOperation(graph(exists).client, create),
    ).toEqual({ ok: false, reason: "exists" });
    const throttled = new GraphError(429, "TooManyRequests", "slow down");
    await expect(
      applyGraphMailboxOperation(graph(throttled).client, create),
    ).rejects.toBe(throttled);
  });

  describe("ごみ箱の中のフォルダの削除を断られたとき", () => {
    const refused = new GraphError(
      403,
      "ErrorCannotDeleteObject",
      "Object cannot be deleted.",
    );
    const target = `/me/mailFolders/${encodeURIComponent(remove.payload.path)}`;

    /** parents は「フォルダ → 親」。DELETE は必ず断り、permanentDelete の結果は指定する。 */
    function mailbox(parents: Record<string, string>, purge?: GraphError) {
      const calls: string[] = [];
      const client = {
        request: async (method: string, path: string) => {
          calls.push(`${method} ${path}`);
          if (method === "DELETE") throw refused;
          if (purge) throw purge;
        },
        get: async (path: string) => {
          const id = decodeURIComponent(
            path.slice("/me/mailFolders/".length).split("?")[0] ?? "",
          );
          if (id === "deleteditems")
            return { id: "trash", parentFolderId: "root" };
          const parent = parents[id];
          if (!parent) throw new GraphError(404, "ErrorItemNotFound", "");
          return { id, parentFolderId: parent };
        },
      } as unknown as GraphClient;
      return { client, calls };
    }

    it("ごみ箱の中 (孫も含む) なら、完全に削除する呼び出しでやり直す", async () => {
      for (const parents of [
        { [remove.payload.path]: "trash" },
        { [remove.payload.path]: "old", old: "trash", trash: "root" },
      ]) {
        const { client, calls } = mailbox(parents);
        expect(await applyGraphMailboxOperation(client, remove)).toEqual({
          ok: true,
        });
        expect(calls).toEqual([
          `DELETE ${target}`,
          `POST ${target}/permanentDelete`,
        ]);
      }
    });

    it("ごみ箱の外のフォルダは完全に削除せず、失敗として返す", async () => {
      const { client, calls } = mailbox({
        [remove.payload.path]: "inbox",
        inbox: "root",
      });
      expect(await applyGraphMailboxOperation(client, remove)).toEqual({
        ok: false,
        reason: "Object cannot be deleted.",
      });
      expect(calls).toEqual([`DELETE ${target}`]);
    });

    it("完全に削除する呼び出しも断られたら、その理由を返す", async () => {
      const held = new GraphError(403, "ErrorAccessDenied", "held");
      const { client } = mailbox({ [remove.payload.path]: "trash" }, held);
      expect(await applyGraphMailboxOperation(client, remove)).toEqual({
        ok: false,
        reason: "held",
      });
    });
  });
});
