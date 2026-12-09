import { describe, expect, it } from "vitest";
import {
  accountSettingsPath,
  buildSettingsRoute,
  parseSettingsRoute,
} from "@/lib/settings-route";

const ACCOUNT = "019ab000-0000-7000-8000-000000000001";

describe("設定のアカウントの詳細の URL", () => {
  it("アカウントのページの下の ID を読む", () => {
    expect(parseSettingsRoute(`/settings/common/accounts/${ACCOUNT}`)).toEqual({
      page: { group: "common", page: "accounts" },
      account: ACCOUNT,
    });
    expect(parseSettingsRoute("/settings/common/accounts")).toEqual({
      page: { group: "common", page: "accounts" },
      account: null,
    });
  });

  it("ほかのページや形の合わない ID は、詳細として読まない", () => {
    expect(parseSettingsRoute(`/settings/mail/list/${ACCOUNT}`)?.account).toBe(
      null,
    );
    expect(
      parseSettingsRoute("/settings/common/accounts/a%2Fb")?.account,
    ).toBeNull();
    expect(parseSettingsRoute(`/settings/accounts/${ACCOUNT}`)).toEqual({
      page: { group: "common", page: "accounts" },
      account: null,
    });
  });

  it("詳細の URL を組み立てる", () => {
    expect(accountSettingsPath(ACCOUNT)).toBe(
      `/settings/common/accounts/${ACCOUNT}`,
    );
    expect(buildSettingsRoute({ group: "mail", page: "list" }, ACCOUNT)).toBe(
      "/settings/mail/list",
    );
    expect(buildSettingsRoute(null, ACCOUNT)).toBe("/settings");
  });
});
