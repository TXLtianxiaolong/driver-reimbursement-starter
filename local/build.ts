import { denoPlugins } from "@luca/esbuild-deno-loader";
import * as esbuild from "esbuild";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const path = (relativePath: string) => fileURLToPath(new URL(relativePath, root));

try {
  await esbuild.build({
    entryPoints: [path("frontend/src/main.tsx")],
    outfile: path("local-dist/assets/app.js"),
    absWorkingDir: path("."),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    jsxImportSource: "react",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
    legalComments: "none",
    plugins: denoPlugins({ configPath: path("deno.json") }) as esbuild.Plugin[],
  });
  const html = await Deno.readTextFile(path("frontend/index.html"));
  const entry = 'src="/src/main.tsx"';
  if (!html.includes(entry)) throw new Error("找不到前端入口。");
  await Deno.writeTextFile(
    path("local-dist/index.html"),
    html.replace(entry, 'src="/assets/app.js"'),
  );
} finally {
  await esbuild.stop();
}
