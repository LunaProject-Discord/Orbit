import { zValidator } from "@hono/zod-validator";
import { type Database, passkeys, users } from "@orbit/db";
import { isAPIError } from "better-auth/api";
import { count, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../auth.js";
import { type AppEnv, withoutCookies } from "../context.js";
import { deleteUser } from "../lib/delete-user.js";
import { canSelfRegister, passwordLoginEnabled } from "../lib/login-policy.js";
import { createRateWindow } from "../lib/rate-window.js";
import { listEnabledSsoProviders } from "../lib/sso-providers.js";
import type { SystemMailer } from "../lib/system-mail.js";
import { hasPassword, isFreshSession } from "./security-sso.js";

/** メールのリンクを開いたあとに戻る Web の画面。 */
export function emailChangedUrl(webOrigin: string): string {
  return `${webOrigin}/login?notice=email-changed`;
}

// biome-ignore lint/suspicious/noControlCharactersInRegex: 制御文字を弾くための正規表現
const noControl = /^[^\u0000-\u001f\u007f]*$/;

/** 表示名。前後の空白は除き、改行などの制御文字は受け付けない。 */
const nameBody = z.object({
  name: z.string().trim().min(1).max(100).regex(noControl),
});

const setPasswordBody = z.object({
  newPassword: z.string().min(1).max(1024),
});

const deleteAccountBody = z.object({
  /** パスワードを持つ利用者は必須。持たない利用者 (IdP で作った人) は省く。 */
  password: z.string().min(1).max(1024).optional(),
});

/**
 * パスワードを持たない利用者がアカウントを削除するときに求める、ログインしてからの時間。
 * パスワードで本人を確かめられないので、ログインし直した直後の端末だけにする。
 */
export const DELETE_ACCOUNT_FRESH_MS = 10 * 60_000;

const emailBody = z.object({
  newEmail: z.email().max(320),
  password: z.string().min(1).max(1024),
});

type Deps = {
  db: Database;
  auth: Auth;
  webOrigin: string;
  /** 利用者へメールを送れるか (再設定とメールアドレスの変更が使えるか)。 */
  mailEnabled: boolean;
  mailer: SystemMailer | null;
};

/** ログイン前の画面が使う、サーバーの対応状況。 */
export function authFeatureRoutes({
  db,
  mailEnabled,
}: Pick<Deps, "db" | "mailEnabled">) {
  const app = new Hono();
  app.get("/auth-features", async (c) =>
    c.json({
      /** パスワードの再設定とメールアドレスの変更 (メールを送れるサーバーだけ)。 */
      mail: mailEnabled,
      /** ログイン画面に出す IdP (SSO)。 */
      sso: await listEnabledSsoProviders(db),
      /** パスワードでログインできる (管理者が止めていない)。 */
      passwordLogin: await passwordLoginEnabled(db),
      /** 招待なしで新規登録できる (管理者がインスタンスを公開している)。 */
      signUp: await canSelfRegister(db),
    }),
  );
  return app;
}

/**
 * ログインまわりの設定のうち、Better Auth の API (/v1/auth/*) に無いもの。
 * パスワードの変更、2 段階認証、パスキーは、画面が /v1/auth/* を直接呼ぶ。
 */
export function securityRoutes({
  db,
  auth,
  webOrigin,
  mailEnabled,
  mailer,
}: Deps) {
  const app = new Hono<AppEnv>();

  app.get("/", async (c) => {
    const [row] = await db
      .select({
        email: users.email,
        twoFactorEnabled: users.twoFactorEnabled,
      })
      .from(users)
      .where(eq(users.id, c.var.user.id));
    const [passkeyRow] = await db
      .select({ value: count() })
      .from(passkeys)
      .where(eq(passkeys.userId, c.var.user.id));
    return c.json({
      email: row?.email ?? c.var.user.email,
      twoFactorEnabled: row?.twoFactorEnabled ?? false,
      passkeyCount: passkeyRow?.value ?? 0,
      mail: mailEnabled,
      /** パスワードを持っているか (IdP で作った利用者は持たない)。 */
      hasPassword: await hasPassword(db, c.var.user.id),
    });
  });

  /**
   * パスワードを持たない利用者 (IdP で作った人) が、パスワードを設定する。
   * すでにあれば PASSWORD_ALREADY_SET (変更は /v1/auth/change-password)。
   * 最近ログインした端末だけ (漏れた古いトークンで、持ち主の知らないパスワードを足されないように)。
   */
  // パスワードの確認の回数の制限 (利用者ごと)。Better Auth の回数制限は HTTP の受け口にしか
  // 掛からないので、ここで確かめる分は自前で数える (盗まれたセッションでの総当たりを防ぐ)。
  const passwordChecks = createRateWindow({
    limit: 10,
    windowMs: 15 * 60_000,
  });

  app.post("/password", zValidator("json", setPasswordBody), async (c) => {
    if (!(await isFreshSession(auth, c.req.raw.headers))) {
      return c.json({ error: "SESSION_NOT_FRESH" }, 403);
    }
    const { newPassword } = c.req.valid("json");
    try {
      await auth.api.setPassword({
        body: { newPassword },
        headers: withoutCookies(c.req.raw.headers),
      });
    } catch (error) {
      if (isAPIError(error)) {
        const code =
          (error.body as { code?: string } | undefined)?.code ?? "set_failed";
        return c.json({ error: code }, 400);
      }
      throw error;
    }
    return c.json({ status: "set" });
  });

  /**
   * ログインに使うメールアドレスの変更を申し込む。
   * いまのパスワードを確かめてから、新しいアドレスへ確認のメールを送る。
   * そのメールのリンクを開くまで、アドレスは変わらない。
   */
  /** 自分の名前 (表示名) を変える。ログインには使わないので、パスワードは尋ねない。 */
  app.put("/name", zValidator("json", nameBody), async (c) => {
    const { name } = c.req.valid("json");
    await db.update(users).set({ name }).where(eq(users.id, c.var.user.id));
    return c.json({ name });
  });

  /**
   * Orbit のアカウントを削除する。元に戻せない。
   * パスワードを持つ利用者はパスワードを、持たない利用者はログインし直した直後であることを確かめる。
   * メールアカウント・カレンダー・連絡先など、Orbit に保存したものはすべて消える
   * (メールサーバーなどにある原本はそのまま)。
   */
  app.post(
    "/delete-account",
    zValidator("json", deleteAccountBody),
    async (c) => {
      const user = c.var.user;
      const headers = c.req.raw.headers;
      const { password } = c.req.valid("json");
      if (await hasPassword(db, user.id)) {
        if (!password) return c.json({ error: "invalid_password" }, 400);
        if (!passwordChecks.take(user.id)) {
          return c.json({ error: "too_many_attempts" }, 429);
        }
        try {
          await auth.api.verifyPassword({
            body: { password },
            headers: withoutCookies(headers),
          });
        } catch (error) {
          if (isAPIError(error)) {
            return c.json({ error: "invalid_password" }, 400);
          }
          throw error;
        }
      } else {
        const session = await auth.api.getSession({
          headers: withoutCookies(headers),
        });
        if (
          !session ||
          Date.now() - new Date(session.session.createdAt).getTime() >
            DELETE_ACCOUNT_FRESH_MS
        ) {
          return c.json({ error: "SESSION_NOT_FRESH" }, 403);
        }
      }
      if (!(await deleteUser(db, user.id))) {
        return c.json({ error: "not_found" }, 404);
      }
      console.log(`利用者 ${user.id} が自分のアカウントを削除しました`);
      // 本人でなかった場合に気付けるよう、削除したことを知らせる。届かなくても削除は済んでいる。
      void mailer
        ?.send({
          to: user.email,
          subject: "Orbit のアカウントを削除しました",
          lines: [
            `${user.name} さん`,
            "Orbit のアカウントを削除しました。Orbit に保存していたメールアカウント・カレンダー・連絡先・設定は、すべて削除されています。",
            "メールサーバーやカレンダーのサービスにあるメールや予定はそのまま残っています。",
          ],
          footer: [
            "Orbit をご利用いただき、ありがとうございました。",
            "心当たりがない場合は、Orbit の管理者にお問い合わせください。",
          ],
        })
        .catch((error: unknown) => {
          console.error(
            "アカウントの削除の知らせを送れませんでした:",
            error instanceof Error ? error.message : error,
          );
        });
      return c.body(null, 204);
    },
  );

  app.post("/email", zValidator("json", emailBody), async (c) => {
    if (!mailEnabled) return c.json({ error: "mail_disabled" }, 400);
    const { password } = c.req.valid("json");
    const newEmail = c.req.valid("json").newEmail.trim().toLowerCase();
    if (newEmail === c.var.user.email.toLowerCase()) {
      return c.json({ error: "same_email" }, 400);
    }
    // セッションは Bearer で確かめてあるので、Cookie は Better Auth へ渡さない。
    const headers = withoutCookies(c.req.raw.headers);
    if (!passwordChecks.take(c.var.user.id)) {
      return c.json({ error: "too_many_attempts" }, 429);
    }
    try {
      await auth.api.verifyPassword({ body: { password }, headers });
    } catch (error) {
      if (isAPIError(error)) return c.json({ error: "invalid_password" }, 400);
      throw error;
    }
    try {
      await auth.api.changeEmail({
        body: { newEmail, callbackURL: emailChangedUrl(webOrigin) },
        headers,
      });
    } catch (error) {
      if (isAPIError(error)) return c.json({ error: "change_failed" }, 400);
      throw error;
    }
    // いまのアドレスにも知らせる (本人でなければ気付けるように)。届かなくても申し込みは通す。
    void mailer
      ?.send({
        to: c.var.user.email,
        subject: "Orbit のメールアドレスの変更の申し込み",
        lines: [
          `${c.var.user.name} さん`,
          `Orbit のログインに使うメールアドレスを ${newEmail} に変更する申し込みがありました。新しいアドレスへ届く確認のメールのリンクを開くと、変更が完了します。`,
        ],
        footer: [
          "心当たりがない場合は、すぐに Orbit のパスワードを変更してください。",
        ],
      })
      .catch((error: unknown) => {
        console.error(
          "メールアドレスの変更の知らせを送れませんでした:",
          error instanceof Error ? error.message : error,
        );
      });
    return c.json({ status: "sent" });
  });

  return app;
}
