import { describe, expect, it } from "vitest";
import {
  adminPagePath,
  isAdminConsolePath,
  parseAdminUrl,
} from "./admin-route";

describe("管理画面の URL", () => {
  it("/admin はページを選んでいない状態", () => {
    expect(parseAdminUrl("/admin")).toEqual({ page: null, canonical: null });
    expect(parseAdminUrl("/admin/")).toEqual({ page: null, canonical: null });
  });

  it("/admin/<ページ> を読む", () => {
    expect(parseAdminUrl("/admin/invitations")).toEqual({
      page: "invitations",
      canonical: null,
    });
    expect(parseAdminUrl("/admin/registration/")).toEqual({
      page: "registration",
      canonical: null,
    });
  });

  it("以前の ?section=… は、パスの形に書き換える (ほかのクエリは残す)", () => {
    expect(parseAdminUrl("/admin?section=sso")).toEqual({
      page: "sso",
      canonical: "/admin/sso",
    });
    expect(parseAdminUrl("/admin?section=security&notice=setup")).toEqual({
      page: "account",
      canonical: "/admin/account?notice=setup",
    });
    expect(parseAdminUrl("/admin?section=unknown")).toEqual({
      page: null,
      canonical: "/admin",
    });
  });

  it("知らないページは /admin へ書き換える", () => {
    expect(parseAdminUrl("/admin/nope")).toEqual({
      page: null,
      canonical: "/admin",
    });
  });

  it("ページから URL を作る", () => {
    expect(adminPagePath(null)).toBe("/admin");
    expect(adminPagePath("password")).toBe("/admin/password");
  });

  it("初回セットアップは管理画面のパスに含めない", () => {
    expect(isAdminConsolePath("/admin")).toBe(true);
    expect(isAdminConsolePath("/admin/users")).toBe(true);
    expect(isAdminConsolePath("/admin/setup")).toBe(false);
    expect(isAdminConsolePath("/administrator")).toBe(false);
    expect(isAdminConsolePath("/mail")).toBe(false);
  });
});
