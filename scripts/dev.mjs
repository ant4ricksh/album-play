// Local dev server: serves public/ and runs the same api/actions.ts
// handler Vercel runs in production (bundled on the fly with esbuild).
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const port = Number(process.env.PORT || 41783);

const bundle = path.join(root, ".dev", "actions.mjs");
fs.mkdirSync(path.dirname(bundle), { recursive: true });
await build({
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "esm",
  entryPoints: ["api/actions.ts"],
  outfile: bundle,
});
const { default: handler } = await import(pathToFileURL(bundle).href);

const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css" };
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  if (url.pathname === "/api/actions") return handler(req, res);
  const file = url.pathname === "/" ? "index.html" : url.pathname.slice(1);
  const full = path.join(root, "public", file);
  if (!full.startsWith(path.join(root, "public")) || !fs.existsSync(full)) {
    res.writeHead(404); return res.end("Not found");
  }
  res.writeHead(200, { "Content-Type": types[path.extname(full)] ?? "application/octet-stream" });
  res.end(fs.readFileSync(full));
});
server.listen(port, "127.0.0.1", () =>
  console.log(`Album Play dev server at http://127.0.0.1:${port}/`));
