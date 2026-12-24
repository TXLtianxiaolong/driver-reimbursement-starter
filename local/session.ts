import { timingSafeEqual } from "node:crypto";
import { db } from "./db.ts";
import { HttpError, json, readJson } from "./http.ts";

const cookieName = "classroom_session";
// Previous versions can still authenticate with an unexpired session.
const previousCookieName = "reimbursement_session";
const accounts = [
  { username: "user", password: "user-local", displayName: "测试用户", role: "user" },
  { username: "admin", password: "admin-local", displayName: "测试管理员", role: "admin" },
  { username: "user2", password: "user2-local", displayName: "第二位测试用户", role: "user" },
];
const encoder = new TextEncoder();

export interface LocalUser {
  subject: string;
  displayName: string;
  role: "user" | "admin";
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

export function requireAdmin(request: Request): LocalUser {
  const user = requireUser(request);
  if (user.role !== "admin") throw new HttpError(403, "当前账号没有管理员权限。");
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
  const includeSecondUser = Deno.env.get("APP_SEED_SECOND_USER") === "1";
  await db().tx(async (tx) => {
    await tx.query("select pg_advisory_xact_lock(1279417681, 2)");
    for (const account of includeSecondUser ? accounts : accounts.slice(0, 2)) {
      const previous = await tx.queryOne(
        "select subject from local_users where username = $1",
        [account.username],
      );
      if (previous) continue;
      const salt = hex(crypto.getRandomValues(new Uint8Array(16)));
      await tx.query(
        `insert into local_users
          (subject, username, display_name, password_salt, password_hash, role)
         values ($1, $2, $3, $4, $5, $6)`,
        [
          `user:${crypto.randomUUID()}`,
          account.username,
          account.displayName,
          salt,
          await passwordHash(account.password, salt),
          account.role,
        ],
      );
    }
  });
}

function portal(request: Request) {
  const prefix = new URL(request.url).pathname.split("/")[1];
  return prefix === "driver" || prefix === "finance" ? prefix : "";
}
function sessionTokens(request: Request): string[] {
  const cookies = (request.headers.get("cookie") ?? "").split(";").map((part) => part.trim());
  const scope = portal(request);
  return (scope ? [cookieName + "_" + scope] : [cookieName, previousCookieName]).flatMap((name) => {
    const prefix = `${name}=`;
    const matches = cookies.filter((part) => part.startsWith(prefix));
    if (matches.length !== 1) return [];
    const token = matches[0].slice(prefix.length);
    return /^[0-9a-f]{64}$/.test(token) ? [token] : [];
  });
}

export async function attachSession(request: Request): Promise<void> {
  const [token] = sessionTokens(request);
  if (!token) return;
  const user = await db().queryOne<LocalUser>(
    `select u.subject, u.display_name as "displayName", u.role
       from local_sessions s
       join local_users u on u.subject = s.subject
      where s.token_hash = $1 and s.expires_at > now()`,
    [await hashToken(token)],
  );
  const scope = portal(request);
  if (user && (!scope || user.role === (scope === "finance" ? "admin" : "user"))) {
    requestUsers.set(request, user);
  }
}

function sessionCookie(request: Request, token: string, ttl: number): string {
  const scope = portal(request);
  const name = scope ? cookieName + "_" + scope : cookieName;
  return `${name}=${token}; Path=/${scope}; HttpOnly; SameSite=Strict; Max-Age=${ttl}`;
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
    const previousHashes = await Promise.all(sessionTokens(request).map(hashToken));
    if (path === "/api/session/logout") {
      if (previousHashes.length > 0) {
        await db().query("delete from local_sessions where token_hash = any($1::text[])", [
          previousHashes,
        ]);
      }
      return json({ user: null }, 200, { "set-cookie": sessionCookie(request, "", 0) });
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
      `select subject, display_name as "displayName", role, password_salt, password_hash
         from local_users where username = $1`,
      [username],
    );
    const hash = await passwordHash(password, account?.password_salt ?? "local-login-check");
    const matches = timingSafeEqual(
      encoder.encode(hash),
      encoder.encode(account?.password_hash ?? "0".repeat(64)),
    );
    if (!account || !matches) throw new HttpError(401, "账号或密码不正确。");

    const scope = portal(request);
    if (scope && account.role !== (scope === "finance" ? "admin" : "user")) {
      throw new HttpError(
        403,
        scope === "finance" ? "请使用财务账号登录。" : "请使用司机账号登录。",
      );
    }
    const token = hex(crypto.getRandomValues(new Uint8Array(32)));
    const tokenHash = await hashToken(token);
    await db().tx(async (tx) => {
      await tx.query(
        "delete from local_sessions where expires_at <= now() or token_hash = any($1::text[])",
        [previousHashes],
      );
      await tx.query(
        `insert into local_sessions(token_hash, subject, expires_at)
         values ($1, $2, now() + $3::integer * interval '1 second')`,
        [tokenHash, account.subject, ttl],
      );
    });
    const user: LocalUser = {
      subject: account.subject,
      displayName: account.displayName,
      role: account.role,
    };
    return json({ user }, 200, { "set-cookie": sessionCookie(request, token, ttl) });
  };
}
