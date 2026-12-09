import { build } from "esbuild";
import { cp, mkdir } from "node:fs/promises";
await mkdir("dist/public", { recursive: true });
await cp("public", "dist/public", { recursive: true });
await build({
  entryPoints: ["server.ts", "probe.ts"],
  platform: "node",
  target: "node24",
  bundle: true,
  format: "esm",
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
});
await build({
  entryPoints: ["app.tsx"],
  bundle: true,
  format: "esm",
  jsx: "automatic",
  minify: true,
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: "dist/public/app.js",
});
