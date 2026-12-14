// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import {
  appLinkProfileChoice,
  type LinkBrowser,
  linkOpenArgs,
  linkProfileChoice,
  matchingProfile,
  parseLinkProfiles,
  resetLinkProfilesForTest,
  setAppLinkProfileChoice,
  setLinkProfileChoice,
} from "@/lib/link-profiles";

const BROWSERS: LinkBrowser[] = [
  {
    id: "edge",
    name: "Microsoft Edge",
    profiles: [
      { id: "Default", name: "個人", email: "aoi@outlook.jp" },
      { id: "Profile 1", name: "仕事", email: "Aoi@Contoso.com" },
    ],
  },
  {
    id: "firefox",
    name: "Firefox",
    profiles: [{ id: "default-release", name: "default-release", email: null }],
  },
];

afterEach(() => {
  window.localStorage.clear();
  resetLinkProfilesForTest();
});

describe("parseLinkProfiles", () => {
  it("形の正しい行だけを読む", () => {
    expect(
      parseLinkProfiles(
        JSON.stringify({
          a: { mode: "default" },
          b: { mode: "profile", browser: "edge", profile: "Profile 1" },
          c: { mode: "profile", browser: "edge" },
          d: "auto",
        }),
      ),
    ).toEqual({
      a: { mode: "default" },
      b: { mode: "profile", browser: "edge", profile: "Profile 1" },
    });
    expect(parseLinkProfiles("not json")).toEqual({});
    expect(parseLinkProfiles(null)).toEqual({});
  });
});

describe("setLinkProfileChoice", () => {
  it("選んだ内容を端末に保存し、全体の設定に従うに戻すと行を消す", () => {
    expect(linkProfileChoice("a")).toEqual({ mode: "auto" });
    setLinkProfileChoice("a", {
      mode: "profile",
      browser: "firefox",
      profile: "default-release",
    });
    resetLinkProfilesForTest();
    expect(linkProfileChoice("a")).toEqual({
      mode: "profile",
      browser: "firefox",
      profile: "default-release",
    });
    setLinkProfileChoice("a", { mode: "auto" });
    expect(linkProfileChoice("a")).toEqual({ mode: "auto" });
    setLinkProfileChoice("a", null);
    expect(
      JSON.parse(window.localStorage.getItem("orbit.link-profiles.v1") ?? ""),
    ).toEqual({});
  });

  it("アカウントで選んでいなければ、アプリ全体の設定に従う", () => {
    expect(appLinkProfileChoice()).toEqual({ mode: "auto" });
    setAppLinkProfileChoice({ mode: "default" });
    expect(linkProfileChoice("a")).toEqual({ mode: "default" });
    setLinkProfileChoice("a", { mode: "auto" });
    expect(linkProfileChoice("a")).toEqual({ mode: "auto" });
    expect(linkProfileChoice("b")).toEqual({ mode: "default" });
    resetLinkProfilesForTest();
    expect(appLinkProfileChoice()).toEqual({ mode: "default" });
    setAppLinkProfileChoice({ mode: "auto" });
    expect(
      JSON.parse(window.localStorage.getItem("orbit.link-profiles.v1") ?? ""),
    ).toEqual({ a: { mode: "auto" } });
  });
});

describe("linkOpenArgs", () => {
  it("選び方ごとに、アプリ側へ渡す指定を作る", () => {
    expect(linkOpenArgs({ mode: "auto" }, "a@example.com")).toEqual({
      email: "a@example.com",
    });
    expect(linkOpenArgs({ mode: "auto" }, null)).toEqual({});
    expect(linkOpenArgs({ mode: "default" }, "a@example.com")).toEqual({});
    expect(
      linkOpenArgs(
        { mode: "profile", browser: "edge", profile: "Default" },
        "a@example.com",
      ),
    ).toEqual({ target: { browser: "edge", profile: "Default" } });
  });
});

describe("matchingProfile", () => {
  it("大文字と小文字を区別せずにアドレスで探す", () => {
    expect(matchingProfile(BROWSERS, "aoi@contoso.com")?.profile.id).toBe(
      "Profile 1",
    );
    expect(matchingProfile(BROWSERS, "aoi@icloud.com")).toBeNull();
    expect(matchingProfile(BROWSERS, "")).toBeNull();
  });
});
