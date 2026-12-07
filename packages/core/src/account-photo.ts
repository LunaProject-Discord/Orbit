import { createHash } from "node:crypto";

/**
 * アカウントのプロフィール写真 (自分の写真) の取得。Microsoft は Graph の /me/photo
 * (User.Read で取れる)、Google は userinfo の picture (scope に profile が要る) から取る。
 * 取得した画像は @orbit/db の account-photos.ts が account_photos に保存する。
 */

export type AccountPhotoImage = { contentType: string; data: Buffer };

/** 写真の大きさの上限。Graph の 240x240 や Google の s240 は数十 KB。 */
export const MAX_ACCOUNT_PHOTO_BYTES = 256 * 1024;
/** 取り出す写真の一辺の大きさ (px)。画面では 24px ほどで出すので、高解像度の画面でも足りる。 */
const PHOTO_SIZE = 240;
const REQUEST_TIMEOUT_MS = 10_000;
/** SVG は中にスクリプトを書けるので受け取らない。 */
const ALLOWED_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
]);

const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";
const GOOGLE_PROFILE_SCOPES = [
  "profile",
  "https://www.googleapis.com/auth/userinfo.profile",
];

type Fetch = typeof fetch;

/** 写真の中身を表す値 (accounts.photo_hash)。 */
export function accountPhotoHash(data: Buffer): string {
  return createHash("sha256").update(data).digest("hex").slice(0, 16);
}

/** Google で、プロフィール (写真) を読む権限を許可されているか。 */
export function hasGoogleProfileScope(scope: string): boolean {
  const granted = new Set(scope.split(/\s+/));
  return GOOGLE_PROFILE_SCOPES.some((value) => granted.has(value));
}

/** 応答の本文を、上限を超えたら打ち切って読む。超えたら null。 */
async function readLimited(response: Response): Promise<Buffer | null> {
  const length = Number(response.headers.get("content-length") ?? "");
  if (Number.isFinite(length) && length > MAX_ACCOUNT_PHOTO_BYTES) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.body) return Buffer.alloc(0);
  const chunks: Buffer[] = [];
  let total = 0;
  const reader = response.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_ACCOUNT_PHOTO_BYTES) {
      await reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

/** 画像の応答を確かめて取り出す。画像でない・大きすぎるものは null。 */
async function imageOf(response: Response): Promise<AccountPhotoImage | null> {
  const contentType = (response.headers.get("content-type") ?? "")
    .split(";")[0]
    ?.trim()
    .toLowerCase();
  if (!contentType || !ALLOWED_TYPES.has(contentType)) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  const data = await readLimited(response);
  if (!data || data.length === 0) return null;
  return { contentType, data };
}

/** 画像の先頭のバイトから、種類を確かめる (申告された Content-Type だけを信じない)。 */
function sniffImageType(data: Buffer): string | null {
  if (
    data.length >= 3 &&
    data[0] === 0xff &&
    data[1] === 0xd8 &&
    data[2] === 0xff
  ) {
    return "image/jpeg";
  }
  if (
    data.length >= 8 &&
    data
      .subarray(0, 8)
      .equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
  ) {
    return "image/png";
  }
  if (
    data.length >= 6 &&
    /^GIF8[79]a$/.test(data.subarray(0, 6).toString("latin1"))
  ) {
    return "image/gif";
  }
  if (
    data.length >= 12 &&
    data.subarray(0, 4).toString("latin1") === "RIFF" &&
    data.subarray(8, 12).toString("latin1") === "WEBP"
  ) {
    return "image/webp";
  }
  return null;
}

/**
 * 利用者が載せた画像を確かめる。JPEG / PNG / GIF / WebP で、中身がその種類で、
 * 大きさが上限以内のものだけ。それ以外は null。
 */
export function accountPhotoFromUpload(data: Buffer): AccountPhotoImage | null {
  if (data.length === 0 || data.length > MAX_ACCOUNT_PHOTO_BYTES) return null;
  const contentType = sniffImageType(data);
  return contentType ? { contentType, data } : null;
}

export class AccountPhotoError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "AccountPhotoError";
  }
}

/**
 * Microsoft のアカウントの写真を Graph から取る。写真が無ければ null (Graph は 404 を返す)。
 * 大きさを指定した写真を持たないアカウントがあるので、無ければ元の大きさの写真を試す。
 */
export async function fetchMicrosoftPhoto(
  accessToken: string,
  fetchFn: Fetch = fetch,
): Promise<AccountPhotoImage | null> {
  const urls = [
    `https://graph.microsoft.com/v1.0/me/photos/${PHOTO_SIZE}x${PHOTO_SIZE}/$value`,
    "https://graph.microsoft.com/v1.0/me/photo/$value",
  ];
  for (const url of urls) {
    const response = await fetchFn(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404) {
      await response.body?.cancel().catch(() => {});
      continue;
    }
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new AccountPhotoError(
        `Microsoft の写真を取得できませんでした (HTTP ${response.status})。`,
        response.status,
      );
    }
    return await imageOf(response);
  }
  return null;
}

/**
 * Google のアカウントの写真の URL を userinfo から取る。写真が無い (または profile の権限が無い)
 * ときは null。
 */
export async function fetchGooglePictureUrl(
  accessToken: string,
  fetchFn: Fetch = fetch,
): Promise<string | null> {
  const response = await fetchFn(GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new AccountPhotoError(
      `Google のアカウントの情報を取得できませんでした (HTTP ${response.status})。`,
      response.status,
    );
  }
  const body = (await response.json().catch(() => ({}))) as {
    picture?: unknown;
  };
  return typeof body.picture === "string" && isGooglePictureUrl(body.picture)
    ? body.picture
    : null;
}

/**
 * Google の写真の置き場所か。userinfo の値でも、サーバーから取りに行くので、
 * Google の画像のサーバー (*.googleusercontent.com) の https だけを許す。
 */
export function isGooglePictureUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  return (
    url.protocol === "https:" &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    (url.hostname === "googleusercontent.com" ||
      url.hostname.endsWith(".googleusercontent.com"))
  );
}

/**
 * picture の URL を、取り出す大きさの指定に変える。Google の URL は末尾の「=s96-c」で
 * 大きさを決めている。その形でなければそのまま使う。
 */
export function googlePictureUrlAt(value: string, size = PHOTO_SIZE): string {
  return value.replace(/=s\d+(-c)?$/, `=s${size}-c`);
}

/** Google の写真を取りに行く。画像でなければ null。 */
export async function downloadGooglePicture(
  value: string,
  fetchFn: Fetch = fetch,
): Promise<AccountPhotoImage | null> {
  if (!isGooglePictureUrl(value)) return null;
  const response = await fetchFn(googlePictureUrlAt(value), {
    // 転送先は確かめていないので、転送には従わない。
    redirect: "error",
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (response.status === 404) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  if (!response.ok) {
    await response.body?.cancel().catch(() => {});
    throw new AccountPhotoError(
      `Google の写真を取得できませんでした (HTTP ${response.status})。`,
      response.status,
    );
  }
  return await imageOf(response);
}
