const front = "http://127.0.0.1:5173";
const api = "http://127.0.0.1:8001";
Deno.serve({ hostname: "127.0.0.1", port: 5173 }, async (req) => {
  const u = new URL(req.url);
  if (u.origin !== front) return new Response(null, { status: 403 });
  if (u.pathname.startsWith("/api/")) {
    const headers = new Headers(req.headers);
    if (!["GET", "HEAD"].includes(req.method)) {
      if (headers.get("origin") !== front) return new Response(null, { status: 403 });
      headers.set("origin", api);
    }
    for (
      const key of ["host", "connection", "content-length", "transfer-encoding", "accept-encoding"]
    ) headers.delete(key);
    return await fetch(api + u.pathname + u.search, {
      headers,
      method: req.method,
      body: req.body,
      redirect: "manual",
    }).catch(() => new Response(null, { status: 502 }));
  }
  const page = u.pathname === "/";
  if (!page && u.pathname !== "/assets/app.js") return new Response(null, { status: 404 });
  return new Response(
    await Deno.readFile(page ? "frontend/index.html" : "local-dist/assets/app.js"),
    {
      headers: {
        "content-type": page ? "text/html;charset=utf-8" : "text/javascript;charset=utf-8",
        "cache-control": "no-cache",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
      },
    },
  );
});
