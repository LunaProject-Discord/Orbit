import { describe, expect, it, vi } from "vitest";
import {
  AccountPhotoError,
  accountPhotoFromUpload,
  accountPhotoHash,
  downloadGooglePicture,
  fetchGooglePictureUrl,
  fetchMicrosoftPhoto,
  googlePictureUrlAt,
  hasGoogleProfileScope,
  isGooglePictureUrl,
  MAX_ACCOUNT_PHOTO_BYTES,
} from "./account-photo.js";

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);

function image(type: string, body: Buffer = JPEG) {
  return new Response(new Uint8Array(body), {
    status: 200,
    headers: { "Content-Type": type },
  });
}

describe("hasGoogleProfileScope", () => {
  it("profile か userinfo.profile があれば true", () => {
    expect(hasGoogleProfileScope("openid email profile")).toBe(true);
    expect(
      hasGoogleProfileScope(
        "openid https://www.googleapis.com/auth/userinfo.profile https://mail.google.com/",
      ),
    ).toBe(true);
    expect(hasGoogleProfileScope("openid email https://mail.google.com/")).toBe(
      false,
    );
    expect(hasGoogleProfileScope("")).toBe(false);
  });
});

describe("Google の写真の URL", () => {
  it("googleusercontent.com の https だけを許す", () => {
    expect(
      isGooglePictureUrl("https://lh3.googleusercontent.com/a/abc=s96-c"),
    ).toBe(true);
    expect(isGooglePictureUrl("http://lh3.googleusercontent.com/a/abc")).toBe(
      false,
    );
    expect(
      isGooglePictureUrl("https://googleusercontent.com.evil.test/a"),
    ).toBe(false);
    expect(
      isGooglePictureUrl("https://lh3.googleusercontent.com:8443/a/abc"),
    ).toBe(false);
    expect(isGooglePictureUrl("https://example.com/a.png")).toBe(false);
    expect(isGooglePictureUrl("not a url")).toBe(false);
  });

  it("末尾の大きさの指定を 240 に変える", () => {
    expect(
      googlePictureUrlAt("https://lh3.googleusercontent.com/a/abc=s96-c"),
    ).toBe("https://lh3.googleusercontent.com/a/abc=s240-c");
    expect(
      googlePictureUrlAt("https://lh3.googleusercontent.com/a/abc=s96"),
    ).toBe("https://lh3.googleusercontent.com/a/abc=s240-c");
    expect(googlePictureUrlAt("https://lh3.googleusercontent.com/a/abc")).toBe(
      "https://lh3.googleusercontent.com/a/abc",
    );
  });
});

describe("fetchMicrosoftPhoto", () => {
  it("大きさを指定した写真を取る", async () => {
    const fetchFn = vi.fn(async () => image("image/jpeg"));
    const photo = await fetchMicrosoftPhoto("token", fetchFn);
    expect(photo).toEqual({ contentType: "image/jpeg", data: JPEG });
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(String(fetchFn.mock.calls[0]?.[0])).toContain(
      "/me/photos/240x240/$value",
    );
  });

  it("大きさを指定した写真が無ければ元の写真、どちらも無ければ null", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 404 }))
      .mockResolvedValueOnce(image("image/png"));
    expect(await fetchMicrosoftPhoto("token", fetchFn)).toEqual({
      contentType: "image/png",
      data: JPEG,
    });
    const none = vi.fn(async () => new Response(null, { status: 404 }));
    expect(await fetchMicrosoftPhoto("token", none)).toBeNull();
    expect(none).toHaveBeenCalledTimes(2);
  });

  it("SVG や大きすぎる画像は受け取らない", async () => {
    expect(
      await fetchMicrosoftPhoto("token", async () => image("image/svg+xml")),
    ).toBeNull();
    expect(
      await fetchMicrosoftPhoto("token", async () =>
        image("image/jpeg", Buffer.alloc(MAX_ACCOUNT_PHOTO_BYTES + 1)),
      ),
    ).toBeNull();
  });

  it("権限が無いなどで失敗したら投げる", async () => {
    await expect(
      fetchMicrosoftPhoto(
        "token",
        async () => new Response(null, { status: 401 }),
      ),
    ).rejects.toBeInstanceOf(AccountPhotoError);
  });
});

describe("Google の写真", () => {
  it("userinfo の picture を返す (Google の画像のサーバーでなければ null)", async () => {
    const ok = async () =>
      Response.json({
        picture: "https://lh3.googleusercontent.com/a/abc=s96-c",
      });
    expect(await fetchGooglePictureUrl("token", ok)).toBe(
      "https://lh3.googleusercontent.com/a/abc=s96-c",
    );
    expect(
      await fetchGooglePictureUrl("token", async () => Response.json({})),
    ).toBeNull();
    expect(
      await fetchGooglePictureUrl("token", async () =>
        Response.json({ picture: "https://evil.test/a.png" }),
      ),
    ).toBeNull();
  });

  it("写真は 240px で取り、Google の画像のサーバー以外へは行かない", async () => {
    const fetchFn = vi.fn(async () => image("image/jpeg"));
    expect(
      await downloadGooglePicture(
        "https://lh3.googleusercontent.com/a/abc=s96-c",
        fetchFn,
      ),
    ).toEqual({ contentType: "image/jpeg", data: JPEG });
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "https://lh3.googleusercontent.com/a/abc=s240-c",
    );
    const other = vi.fn(async () => image("image/jpeg"));
    expect(
      await downloadGooglePicture("https://example.com/a.jpg", other),
    ).toBeNull();
    expect(other).not.toHaveBeenCalled();
  });
});

describe("accountPhotoHash", () => {
  it("中身が同じなら同じ値", () => {
    expect(accountPhotoHash(JPEG)).toBe(accountPhotoHash(Buffer.from(JPEG)));
    expect(accountPhotoHash(JPEG)).toHaveLength(16);
    expect(accountPhotoHash(JPEG)).not.toBe(accountPhotoHash(Buffer.from([1])));
  });
});

describe("accountPhotoFromUpload", () => {
  it("中身が JPEG / PNG / GIF / WebP の画像だけ受け取る", () => {
    expect(accountPhotoFromUpload(JPEG)?.contentType).toBe("image/jpeg");
    const png = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0,
    ]);
    expect(accountPhotoFromUpload(png)?.contentType).toBe("image/png");
    expect(accountPhotoFromUpload(Buffer.from("GIF89a...."))?.contentType).toBe(
      "image/gif",
    );
    expect(
      accountPhotoFromUpload(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))?.contentType,
    ).toBe("image/webp");
    expect(accountPhotoFromUpload(Buffer.from("<svg></svg>"))).toBeNull();
    expect(accountPhotoFromUpload(Buffer.alloc(0))).toBeNull();
    expect(
      accountPhotoFromUpload(
        Buffer.concat([JPEG, Buffer.alloc(MAX_ACCOUNT_PHOTO_BYTES)]),
      ),
    ).toBeNull();
  });
});
