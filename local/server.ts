import { handleRecognition } from "../backend/recognition.ts";
import { handleClaims } from "./claims.ts";
import { db } from "./db.ts";
import { handleLocalFiles, initializeLocalFiles } from "./files.ts";
import { HttpError, json } from "./http.ts";
import { migrate } from "./migrate.ts";
import { attachSession, createSessionHandler, seedAccounts } from "./session.ts";

const staticHeaders = {
  "cache-control": "no-cache",
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
};

async function readBundle(): Promise<Uint8Array<ArrayBuffer>> {
  try {
    return await Deno.readFile(new URL("../local-dist/assets/app.js", import.meta.url));
  } catch {
    throw new Error("请先从项目根目录运行 deno task build。");
  }
}

async function main(): Promise<void> {
  const port = Number(Deno.env.get("APP_PORT") ?? "8001");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("APP_PORT 应为 1 到 65535 的整数。");
  }
  const origin = `http://127.0.0.1:${port}`;
  const allowedOrigins = new Set([origin, `http://localhost:${port}`]);
  const publicOrigin = Deno.env.get("APP_PUBLIC_ORIGIN")?.trim();
  const publicUrl = publicOrigin ? URL.parse(publicOrigin) : null;
  if (publicOrigin && (publicUrl?.protocol !== "https:" || publicUrl.origin !== publicOrigin)) {
    throw new Error("APP_PUBLIC_ORIGIN 必须是 HTTPS 源地址，且末尾不带斜杠。");
  }
  const [page, bundle] = await Promise.all([
    Deno.readFile(new URL("../frontend/index.html", import.meta.url)),
    readBundle(),
  ]);
  await initializeLocalFiles();
  try {
    await migrate();
    await seedAccounts();
  } catch (error) {
    console.error("本地数据库初始化失败", {
      errorType: error instanceof Error ? error.name : typeof error,
      errorCode: typeof error === "object" && error && "fields" in error
        ? (error.fields as { code?: string } | undefined)?.code
        : undefined,
    });
    await db().close().catch(() => {});
    throw new Error("请检查 DATABASE_URL、数据库权限及 PostgreSQL 是否已启动。");
  }

  const handleSession = createSessionHandler();
  const server = Deno.serve(
    { hostname: "127.0.0.1", port, onListen: () => console.log(`本地应用已启动 ${origin}`) },
    async (request) => {
      try {
        const url = new URL(request.url);
        const expectedOrigin = publicUrl && request.headers.get("host") === publicUrl.host
          ? publicUrl.origin
          : allowedOrigins.has(url.origin) &&
              allowedOrigins.has(`http://${request.headers.get("host")}`)
          ? url.origin
          : null;
        if (!expectedOrigin) return json({ error: "请使用配置的应用地址。" }, 403);
        const path = url.pathname;
        if (path.startsWith("/api/")) {
          if (
            !["GET", "HEAD"].includes(request.method) &&
            request.headers.get("origin") !== expectedOrigin
          ) {
            return json({ error: "请从应用页面提交请求。" }, 403);
          }
          await attachSession(request);
          const response = await handleSession(request, path) ??
            await handleClaims(request, url) ??
            await handleLocalFiles(request) ??
            await handleRecognition(request, path);
          return response ?? json({ error: "接口不存在。" }, 404);
        }
        if (request.method !== "GET" && request.method !== "HEAD") {
          return json({ error: "请求方法不支持。" }, 405);
        }
        if (path !== "/" && path !== "/assets/app.js") return json({ error: "页面不存在。" }, 404);
        const isPage = path === "/";
        return new Response(request.method === "HEAD" ? null : isPage ? page : bundle, {
          headers: {
            ...staticHeaders,
            "content-type": isPage ? "text/html; charset=utf-8" : "text/javascript; charset=utf-8",
          },
        });
      } catch (error) {
        if (error instanceof HttpError) return json({ error: error.message }, error.status);
        console.error("本地请求失败", {
          errorType: error instanceof Error ? error.name : typeof error,
        });
        return json({ error: "操作暂时失败，请稍后重试。" }, 500);
      }
    },
  );
  await server.finished;
  await db().close();
}

if (import.meta.main) {
  try {
    await main();
  } catch (error) {
    console.error(error instanceof Error ? error.message : "本地应用启动失败。");
    Deno.exit(1);
  }
}
