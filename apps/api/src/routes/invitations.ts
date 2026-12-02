import { createHash, randomBytes } from "node:crypto";
import { zValidator } from "@hono/zod-validator";
import { decryptText, encryptText } from "@orbit/core";
import {
  type Database,
  invitations,
  invitationUses,
  sessions,
  users,
} from "@orbit/db";
import { isAPIError } from "better-auth/api";
import {
  and,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { Auth } from "../auth.js";
import { canSelfRegister, passwordLoginEnabled } from "../lib/login-policy.js";
import { clientAddress, createRateWindow } from "../lib/rate-window.js";
import type { AdminEnv } from "./admin.js";

/** パスワードの長さ (auth.ts の minPasswordLength と Better Auth の上限に合わせる)。 */
const MIN_PASSWORD_LENGTH = 12;
const MAX_PASSWORD_LENGTH = 128;
/** まだ使える招待を、同時に持てる数。 */
const MAX_PENDING = 50;
/** 有効期限の上限 (分)。無期限は null で指定する。 */
const MAX_EXPIRES_IN_MINUTES = 30 * 24 * 60;
/** 使える回数の上限。無制限は null で指定する。 */
export const MAX_INVITATION_USES = 100;
/** 一覧で、招待ごとに返す「登録した人」の数。 */
const USES_PER_INVITATION = 20;

const idParam = z.object({ id: z.uuid() });
const email = z.email().max(320);
/** 合言葉は 32 バイトの base64url (43 文字)。 */
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const createBody = z.object({
  /** 誰に渡したかの覚え書き。 */
  label: z.string().trim().max(100).nullable().default(null),
  /** 指定すると、このメールアドレスでしか登録できない (使える回数は 1 回だけ)。 */
  email: email.nullable().default(null),
  /** 有効期限 (分)。null なら無期限。 */
  expiresInMinutes: z
    .number()
    .int()
    .min(30)
    .max(MAX_EXPIRES_IN_MINUTES)
    .nullable()
    .default(7 * 24 * 60),
  /** 使える回数。null なら無制限。 */
  maxUses: z
    .number()
    .int()
    .min(1)
    .max(MAX_INVITATION_USES)
    .nullable()
    .default(1),
});

const registerBody = z.object({
  name: z.string().trim().min(1).max(100),
  email,
  password: z.string().min(1).max(1024),
});

const acceptBody = registerBody.extend({ token });

export function hashInvitationToken(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** 招待リンク。Web は静的に書き出しているので、合言葉はクエリ文字列で渡す。 */
export function invitationUrl(webOrigin: string, value: string): string {
  return `${webOrigin}/invite?token=${value}`;
}

/** まだ使える招待 (期限内で、使える回数が残っている) の条件。 */
const usable = and(
  or(isNull(invitations.expiresAt), gt(invitations.expiresAt, sql`now()`)),
  or(isNull(invitations.maxUses), lt(invitations.uses, invitations.maxUses)),
);

/** いま使える招待を探す。 */
async function findUsable(db: Database, value: string) {
  const [row] = await db
    .select({
      id: invitations.id,
      email: invitations.email,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(and(eq(invitations.tokenHash, hashInvitationToken(value)), usable));
  return row ?? null;
}

type RegisterResult =
  | { ok: true; userId: string; email: string }
  | {
      ok: false;
      error:
        | "password_too_short"
        | "password_too_long"
        | "email_taken"
        | "sign_up_failed";
      status: 400 | 409;
    };

/**
 * 利用者を作る (招待と、公開しているサーバーの新規登録で共通)。
 * signUpAuth は、新規登録を受け付ける設定の Better Auth。確かめ終えたあとにだけ呼ぶ。
 * 登録と同時に作られるセッションは消す (端末は、2 段階認証なども通る通常のログインをする)。
 */
async function registerUser(
  db: Database,
  signUpAuth: Auth,
  input: { name: string; email: string; password: string },
  before?: () => Promise<boolean>,
): Promise<RegisterResult | { ok: false; error: "invalid_invitation" }> {
  const address = input.email.trim().toLowerCase();
  if (input.password.length < MIN_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_short", status: 400 };
  }
  if (input.password.length > MAX_PASSWORD_LENGTH) {
    return { ok: false, error: "password_too_long", status: 400 };
  }
  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${address}`);
  if (existing) return { ok: false, error: "email_taken", status: 409 };
  if (before && !(await before())) {
    return { ok: false, error: "invalid_invitation" };
  }
  try {
    const { user } = await signUpAuth.api.signUpEmail({
      body: { email: address, name: input.name, password: input.password },
    });
    await db.delete(sessions).where(eq(sessions.userId, user.id));
    return { ok: true, userId: user.id, email: address };
  } catch (error) {
    if (isAPIError(error)) {
      const taken = error.body?.code === "USER_ALREADY_EXISTS";
      return taken
        ? { ok: false, error: "email_taken", status: 409 }
        : { ok: false, error: "sign_up_failed", status: 400 };
    }
    throw error;
  }
}

type PublicDeps = {
  db: Database;
  /** 新規登録を受け付ける設定の Better Auth。招待や公開の設定を確かめたあとにだけ使う。 */
  signUpAuth: Auth;
};

/**
 * 招待リンクを開いた人と、公開しているサーバーで新規登録する人が使う受け口。
 * まだ利用者ではないのでログインは無く、招待ではリンクの合言葉 (推測できない長さの乱数) を確かめる。
 */
export function invitationPublicRoutes({ db, signUpAuth }: PublicDeps) {
  const app = new Hono();
  // 利用者を作る操作は、同じ IP アドレスから 1 時間に 10 回まで (公開しているサーバーや、
  // 回数が無制限の招待で、大量に作られないように)。
  const registrations = createRateWindow({ limit: 10, windowMs: 3_600_000 });

  /** 招待が使えるかを確かめる (登録画面を出す前に呼ぶ)。 */
  app.get(
    "/invitations/lookup",
    zValidator("query", z.object({ token: z.string().max(200) })),
    async (c) => {
      const parsed = token.safeParse(c.req.valid("query").token);
      const invitation = parsed.success
        ? await findUsable(db, parsed.data)
        : null;
      // 無い・使い切った・期限切れは区別しない。
      if (!invitation) return c.json({ error: "invalid_invitation" }, 404);
      // パスワードでのログインを止めているサーバーでは、パスワードで登録しても使えない。
      if (!(await passwordLoginEnabled(db))) {
        return c.json({ error: "password_login_disabled" }, 403);
      }
      return c.json({
        email: invitation.email,
        expiresAt: invitation.expiresAt,
      });
    },
  );

  /** 招待を使って利用者を作る。ログインは、このあと通常の手順で行う。 */
  app.post("/invitations/accept", zValidator("json", acceptBody), async (c) => {
    const body = c.req.valid("json");
    const address = body.email.trim().toLowerCase();
    const invitation = await findUsable(db, body.token);
    if (!invitation) return c.json({ error: "invalid_invitation" }, 404);
    if (!(await passwordLoginEnabled(db))) {
      return c.json({ error: "password_login_disabled" }, 403);
    }
    if (invitation.email && invitation.email.toLowerCase() !== address) {
      return c.json({ error: "email_mismatch" }, 400);
    }
    if (!registrations.take(clientAddress(c.req.raw.headers))) {
      return c.json({ error: "too_many_requests" }, 429);
    }

    // 同じ招待が同時に使われても、回数を超えて作れないよう、先に 1 回分を数える。
    let claimed = false;
    const result = await registerUser(db, signUpAuth, body, async () => {
      const [row] = await db
        .update(invitations)
        .set({ uses: sql`${invitations.uses} + 1` })
        .where(and(eq(invitations.id, invitation.id), usable))
        .returning({ id: invitations.id });
      claimed = row !== undefined;
      return claimed;
    });
    if (!result.ok) {
      // 作れなかったら、数えた 1 回分を戻す。
      if (claimed) {
        await db
          .update(invitations)
          .set({ uses: sql`greatest(${invitations.uses} - 1, 0)` })
          .where(eq(invitations.id, invitation.id));
      }
      if (result.error === "invalid_invitation") {
        return c.json({ error: "invalid_invitation" }, 404);
      }
      return c.json({ error: result.error }, result.status);
    }
    await db
      .insert(invitationUses)
      .values({ invitationId: invitation.id, userId: result.userId });
    // 管理者がメールアドレスを決めた招待なら、そのアドレスは確かめたものとして扱う
    // (IdP のメールアドレスとの自動の結び付けは、確かめた利用者にだけ行う)。
    if (invitation.email) {
      await db
        .update(users)
        .set({ emailVerified: true })
        .where(eq(users.id, result.userId));
    }
    return c.json({ email: result.email }, 201);
  });

  /**
   * 招待なしの新規登録。管理者がインスタンスを公開しているサーバーだけ。
   * メールアドレスは確かめていないものとして扱う (IdP との自動の結び付けはしない)。
   */
  app.post("/sign-up", zValidator("json", registerBody), async (c) => {
    if (!(await canSelfRegister(db))) {
      return c.json({ error: "registration_closed" }, 403);
    }
    if (!registrations.take(clientAddress(c.req.raw.headers))) {
      return c.json({ error: "too_many_requests" }, 429);
    }
    const result = await registerUser(db, signUpAuth, c.req.valid("json"));
    if (!result.ok) {
      if (result.error === "invalid_invitation") {
        return c.json({ error: "registration_closed" }, 403);
      }
      return c.json({ error: result.error }, result.status);
    }
    return c.json({ email: result.email }, 201);
  });

  return app;
}

/** 暗号化した合言葉の追加認証データ。ハッシュを入れ、ほかの招待の行へ写しても復号できないようにする。 */
function tokenContext(tokenHash: string): string {
  return `invitation-token:${tokenHash}`;
}

/** 管理画面からもう一度出すために、合言葉を暗号化する。 */
export function encryptInvitationToken(value: string, key: Buffer): string {
  return encryptText(value, key, tokenContext(hashInvitationToken(value)));
}

/** 暗号化した合言葉を戻す。ハッシュと合わなければ (鍵の取り違えなど) null。 */
export function decryptInvitationToken(
  encrypted: string,
  tokenHash: string,
  key: Buffer,
): string | null {
  try {
    const value = decryptText(encrypted, key, tokenContext(tokenHash));
    return hashInvitationToken(value) === tokenHash ? value : null;
  } catch {
    return null;
  }
}

type AdminDeps = { db: Database; webOrigin: string; encryptionKey: Buffer };

/**
 * 管理者が招待を発行・確認・取り消しする。管理画面の API (/v1/admin/invitations) の下に置き、
 * 管理者のログインは呼び出し元 (routes/admin.ts の requireAdmin) が確かめる。
 */
export function invitationRoutes({ db, webOrigin, encryptionKey }: AdminDeps) {
  const app = new Hono<AdminEnv>();

  /** 発行した招待の一覧。登録した人は、招待ごとに新しい順で USES_PER_INVITATION 人まで。 */
  app.get("/", async (c) => {
    const rows = await db
      .select({
        id: invitations.id,
        label: invitations.label,
        email: invitations.email,
        expiresAt: invitations.expiresAt,
        maxUses: invitations.maxUses,
        uses: invitations.uses,
        createdAt: invitations.createdAt,
        /** リンクをもう一度出せるか (この仕組みより前の招待は出せない)。 */
        copyable: sql<boolean>`${invitations.tokenEncrypted} is not null`,
      })
      .from(invitations)
      .orderBy(desc(invitations.createdAt), desc(invitations.id))
      .limit(200);
    const ids = rows.map((row) => row.id);
    const usedBy = new Map<
      string,
      { name: string | null; email: string | null; usedAt: Date }[]
    >();
    if (ids.length > 0) {
      const ranked = db
        .select({
          invitationId: invitationUses.invitationId,
          userId: invitationUses.userId,
          usedAt: invitationUses.createdAt,
          rank: sql<number>`row_number() over (partition by ${invitationUses.invitationId} order by ${invitationUses.createdAt} desc, ${invitationUses.id} desc)`.as(
            "rank",
          ),
        })
        .from(invitationUses)
        .where(inArray(invitationUses.invitationId, ids))
        .as("ranked");
      const uses = await db
        .select({
          invitationId: ranked.invitationId,
          usedAt: ranked.usedAt,
          name: users.name,
          email: users.email,
        })
        .from(ranked)
        .leftJoin(users, eq(users.id, ranked.userId))
        .where(lte(ranked.rank, USES_PER_INVITATION))
        .orderBy(desc(ranked.usedAt));
      for (const use of uses) {
        const list = usedBy.get(use.invitationId) ?? [];
        list.push({ name: use.name, email: use.email, usedAt: use.usedAt });
        usedBy.set(use.invitationId, list);
      }
    }
    return c.json({
      invitations: rows.map((row) => ({
        ...row,
        usedBy: usedBy.get(row.id) ?? [],
      })),
    });
  });

  /**
   * 招待を発行する。リンクは、この応答でしか返さない (サーバーは合言葉を保存しない)。
   */
  app.post("/", zValidator("json", createBody), async (c) => {
    const body = c.req.valid("json");
    const address = body.email?.trim().toLowerCase() ?? null;
    if (address) {
      // メールアドレスを決めた招待で登録できるのは、その 1 人だけ。
      if (body.maxUses !== 1) {
        return c.json({ error: "email_requires_single_use" }, 400);
      }
      const [existing] = await db
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${address}`);
      if (existing) return c.json({ error: "email_taken" }, 409);
    }
    const [pending] = await db
      .select({ total: count() })
      .from(invitations)
      .where(usable);
    if ((pending?.total ?? 0) >= MAX_PENDING) {
      return c.json({ error: "too_many" }, 409);
    }
    const value = randomBytes(32).toString("base64url");
    const [invitation] = await db
      .insert(invitations)
      .values({
        tokenHash: hashInvitationToken(value),
        tokenEncrypted: encryptInvitationToken(value, encryptionKey),
        createdBy: c.var.admin.id,
        label: body.label || null,
        email: address,
        expiresAt:
          body.expiresInMinutes === null
            ? null
            : new Date(Date.now() + body.expiresInMinutes * 60_000),
        maxUses: body.maxUses,
      })
      .returning({
        id: invitations.id,
        label: invitations.label,
        email: invitations.email,
        expiresAt: invitations.expiresAt,
        maxUses: invitations.maxUses,
        uses: invitations.uses,
        createdAt: invitations.createdAt,
      });
    return c.json(
      {
        invitation: { ...invitation, copyable: true, usedBy: [] },
        url: invitationUrl(webOrigin, value),
      },
      201,
    );
  });

  /**
   * 招待リンクをもう一度出す (コピーし直すため)。一覧には入れず、押したときにだけ返す。
   * 期限切れ・使い切りでも返す (どのリンクだったかを確かめられるように。使えないことは画面が示す)。
   */
  app.get("/:id/link", zValidator("param", idParam), async (c) => {
    const [row] = await db
      .select({
        tokenHash: invitations.tokenHash,
        tokenEncrypted: invitations.tokenEncrypted,
      })
      .from(invitations)
      .where(eq(invitations.id, c.req.valid("param").id));
    if (!row) return c.json({ error: "not_found" }, 404);
    const value = row.tokenEncrypted
      ? decryptInvitationToken(row.tokenEncrypted, row.tokenHash, encryptionKey)
      : null;
    if (!value) return c.json({ error: "link_unavailable" }, 409);
    return c.json({ url: invitationUrl(webOrigin, value) });
  });

  /** 招待を取り消す (一覧から消す)。消しても、この招待で作られた利用者は残る。 */
  app.delete("/:id", zValidator("param", idParam), async (c) => {
    const deleted = await db
      .delete(invitations)
      .where(eq(invitations.id, c.req.valid("param").id))
      .returning({ id: invitations.id });
    if (deleted.length === 0) return c.json({ error: "not_found" }, 404);
    return c.body(null, 204);
  });

  return app;
}
