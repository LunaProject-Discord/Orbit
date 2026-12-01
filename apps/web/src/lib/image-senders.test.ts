// @vitest-environment happy-dom
import type {
  ImageSender,
  RemoteImageSettings,
} from "@orbit/core/remote-images";
import { beforeEach, describe, expect, it } from "vitest";
import { ApiError } from "@/lib/api";
import {
  addImageSender,
  parseRemoteImageSettings,
  refreshImageSenders,
  removeImageSender,
  resetImageSendersForTest,
} from "@/lib/image-senders";

const KEY = "mail.remote-images.v1";

function stored(): RemoteImageSettings {
  return JSON.parse(window.localStorage.getItem(KEY) ?? "null");
}

function sender(
  id: string,
  value: string,
  kind: ImageSender["kind"] = "address",
): ImageSender {
  return { id, kind, value, createdAt: "2026-12-01T00:00:00.000Z" };
}

const list = {
  url: "https://easylist.to/easylist/easyprivacy.txt",
  title: "EasyPrivacy",
  fetchedAt: "2026-11-30T12:00:00.000Z",
  rules: 50000,
  lastError: null,
};

beforeEach(() => {
  window.localStorage.clear();
  resetImageSendersForTest();
});

describe("parseRemoteImageSettings", () => {
  it("形の合わないものは捨てる", () => {
    expect(parseRemoteImageSettings(null)).toEqual({ senders: [], lists: [] });
    expect(
      parseRemoteImageSettings({
        senders: [sender("1", "a@example.com"), { id: 2 }, null],
        lists: [list, { url: 1 }],
      }),
    ).toEqual({ senders: [sender("1", "a@example.com")], lists: [list] });
  });
});

describe("画像を常に表示する差出人の置き場", () => {
  it("サーバーから取得して、端末にも残す", async () => {
    await refreshImageSenders(async () => ({
      senders: [sender("1", "a@example.com")],
      lists: [list],
    }));
    expect(stored()).toEqual({
      senders: [sender("1", "a@example.com")],
      lists: [list],
    });
    // 次に開いたときは、端末に残した内容から始める。
    resetImageSendersForTest();
    await refreshImageSenders(async () => {
      throw new Error("offline");
    });
    expect(stored().senders).toHaveLength(1);
  });

  it("API の無い古いサーバー (404) では、空として動く", async () => {
    window.localStorage.setItem(
      KEY,
      JSON.stringify({ senders: [sender("1", "a@example.com")], lists: [] }),
    );
    await refreshImageSenders(async () => {
      throw new ApiError(404, null, null);
    });
    expect(stored()).toEqual({ senders: [], lists: [] });
  });

  it("足すとすぐ反映し、保存できたらサーバーの内容に置き換える", async () => {
    let finish: (value: ImageSender) => void = () => {};
    const adding = addImageSender(
      "address",
      " News@Example.com ",
      () => new Promise((resolve) => (finish = resolve)),
    );
    expect(stored().senders).toMatchObject([
      { kind: "address", value: "news@example.com" },
    ]);
    finish(sender("server-1", "news@example.com"));
    expect(await adding).toBe(true);
    expect(stored().senders).toEqual([sender("server-1", "news@example.com")]);
  });

  it("保存できなければ元に戻す", async () => {
    const saved = await addImageSender("domain", "example.com", async () => {
      throw new Error("offline");
    });
    expect(saved).toBe(false);
    expect(stored().senders).toEqual([]);
  });

  it("だれでもアドレスを作れるドメインや、形の合わない値は足さない", async () => {
    const save = async () => sender("x", "gmail.com", "domain");
    expect(await addImageSender("domain", "gmail.com", save)).toBe(false);
    expect(await addImageSender("address", "not-an-address", save)).toBe(false);
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it("すでにあるものは足し直さない", async () => {
    await refreshImageSenders(async () => ({
      senders: [sender("1", "example.com", "domain")],
      lists: [],
    }));
    let called = false;
    const saved = await addImageSender("domain", "Example.com", async () => {
      called = true;
      return sender("2", "example.com", "domain");
    });
    expect(saved).toBe(true);
    expect(called).toBe(false);
  });

  it("外すとすぐ反映し、外せなければ戻す", async () => {
    await refreshImageSenders(async () => ({
      senders: [sender("1", "a@example.com"), sender("2", "b@example.com")],
      lists: [],
    }));
    expect(await removeImageSender("1", async () => {})).toBe(true);
    expect(stored().senders.map((item) => item.id)).toEqual(["2"]);
    expect(
      await removeImageSender("2", async () => {
        throw new Error("offline");
      }),
    ).toBe(false);
    expect(stored().senders.map((item) => item.id)).toEqual(["2"]);
  });

  it("保存の途中に届いた古い取得結果で、足したものを消さない", async () => {
    let finish: (value: ImageSender) => void = () => {};
    const adding = addImageSender(
      "address",
      "c@example.com",
      () => new Promise((resolve) => (finish = resolve)),
    );
    await refreshImageSenders(async () => ({ senders: [], lists: [] }));
    finish(sender("3", "c@example.com"));
    expect(await adding).toBe(true);
    expect(stored().senders).toEqual([sender("3", "c@example.com")]);
  });
});
