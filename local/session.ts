import { timingSafeEqual } from "node:crypto";
import { db } from "./db.ts";
import { HttpError, json, readJson } from "./http.ts";

const cookieName = "reimbursement_session";
const accounts = [
  { username: "driver", password: "driver-local", displayName: "测试司机", role: "driver" },
  { username: "finance", password: "finance-local", displayName: "测试财务", role: "finance" },
  { username: "driver2", password: "driver2-local", displayName: "第二位测试司机", role: "driver" },
];
const encoder = new TextEncoder();

export interface LocalUser {
  subject: string;
  displayName: string;
  canReview: boolean;
}

const requestUsers = new WeakMap<Request, LocalUser>();

export function currentUser(request: Request): LocalUser | undefined {
  return requestUsers.get(request);
}

export function requireUser(request: Request): LocalUser {
  const user = currentUser(request);
  if (!user) throw new HttpError(401, "请先登录。");
  return user;
}

export function requireFinance(request: Request): LocalUser {
  const user = requireUser(request);
  if (!user.canReview) throw new HttpError(403, "当前账号没有财务权限。");
  return user;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function hashToken(token: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(token))));
}

async function passwordHash(password: string, salt: string): Promise<string> {
  const key = await crypto.subtle.importKey("raw", encoder.encode(password), "PBKDF2", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: encoder.encode(salt), iterations: 600_000 },
    key,
    256,
  );
  return hex(new Uint8Array(bits));
}

export async function seedAccounts(): Promise<void> {
  const includeSecondDriver = Deno.env.get("APP_SEED_SECOND_DRIVER") === "1";
  await db().tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(1279417681, 2)");
    for (const account of includeSecondDriver ? accounts : accounts.slice(0, 2)) {
      const previous = await tx.queryOne<{ subject: string }>(
        "select subject from local_reimbursement_users where username = $1",
        [account.username],
      );
      const subject = previous?.subject ?? `user:${crypto.randomUUID()}`;
      if (!previous) {
        const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
        await tx.query(
          `insert into local_reimbursement_users
            (subject, username, display_name, password_salt, password_hash, role)
           values ($1, $2, $3, $4, $5, $6)`,
          [
            subject,
            account.username,
            account.displayName,
            salt,
            await passwordHash(account.password, salt),
            account.role,
          ],
        );
      }
    }
  });
}

function sessionToken(request: Request): string | undefined {
  const matches = (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim())
    .filter((part) => part.startsWith(`${cookieName}=`));
  if (matches.length !== 1) return undefined;
  const token = matches[0].slice(cookieName.length + 1);
  return /^[0-9a-f]{64}$/.test(token) ? token : undefined;
}

export async function attachSession(request: Request): Promise<void> {
  const token = sessionToken(request);
  if (!token) return;
  const user = await db().queryOne<LocalUser>(
    `select u.subject, u.display_name as "displayName", u.role = 'finance' as "canReview"
       from local_reimbursement_sessions s
       join local_reimbursement_users u on u.subject = s.subject
      where s.token_hash = $1 and s.expires_at > now()`,
    [await hashToken(token)],
  );
  if (user) requestUsers.set(request, user);
}

function sessionCookie(token: string, ttl: number): string {
  return `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${ttl}`;
}

function sessionTtl(): number {
  const ttl = Number(Deno.env.get("APP_SESSION_TTL_SECONDS") ?? "28800");
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 86400) {
    throw new Error("APP_SESSION_TTL_SECONDS 应为 1 到 86400 的整数。");
  }
  return ttl;
}

export function createSessionHandler() {
  const ttl = sessionTtl();
  return async function handleSession(request: Request, path: string): Promise<Response | null> {
    if (path === "/api/viewer") {
      if (request.method !== "GET") return json({ error: "请使用 GET 查询登录账号。" }, 405);
      return json(requireUser(request));
    }
    if (path === "/api/session") {
      if (request.method !== "GET") return json({ error: "请使用 GET 查询会话。" }, 405);
      return json({ user: currentUser(request) ?? null });
    }
    if (path !== "/api/session/login" && path !== "/api/session/logout") return null;
    if (request.method !== "POST") return json({ error: "请使用 POST 提交。" }, 405);
    const input = await readJson(request, 4096);
    const previousToken = sessionToken(request);
    const previousHash = previousToken ? await hashToken(previousToken) : null;
    if (path === "/api/session/logout") {
      if (previousHash) {
        await db().query("delete from local_reimbursement_sessions where token_hash = $1", [
          previousHash,
        ]);
      }
      return json({ user: null }, 200, { "set-cookie": sessionCookie("", 0) });
    }

    const { username, password } = input;
    if (
      typeof username !== "string" || !/^[a-z0-9_]{1,32}$/.test(username) ||
      typeof password !== "string" || !password || password.length > 160
    ) {
      throw new HttpError(401, "账号或密码不正确。");
    }
    const account = await db().queryOne<
      LocalUser & { password_salt: string; password_hash: string }
    >(
      `select subject, display_name as "displayName", role = 'finance' as "canReview",
              password_salt, password_hash
         from local_reimbursement_users where username = $1`,
      [username],
    );
    const hash = await passwordHash(password, account?.password_salt ?? "local-login-check");
    const matches = timingSafeEqual(
      encoder.encode(hash),
      encoder.encode(account?.password_hash ?? "0".repeat(64)),
    );
    if (!account || !matches) throw new HttpError(401, "账号或密码不正确。");

    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await hashToken(token);
    await db().tx(async (tx) => {
      await tx.query(
        "delete from local_reimbursement_sessions where expires_at <= now() or token_hash = $1",
        [previousHash],
      );
      await tx.query(
        `insert into local_reimbursement_sessions(token_hash, subject, expires_at)
         values ($1, $2, now() + $3::integer * interval '1 second')`,
        [tokenHash, account.subject, ttl],
      );
    });
    const user: LocalUser = {
      subject: account.subject,
      displayName: account.displayName,
      canReview: account.canReview,
    };
    return json({ user }, 200, { "set-cookie": sessionCookie(token, ttl) });
  };
}
