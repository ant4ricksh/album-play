// Builds the static client into public/ (Vercel output directory).
// The API in api/actions.ts is compiled by Vercel itself.
import { build } from "esbuild";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const out = path.join(root, "public");
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

await build({
  absWorkingDir: root,
  bundle: true,
  minify: true,
  entryPoints: ["client/src/main.tsx"],
  jsx: "automatic",
  loader: { ".css": "empty" },
  define: { "process.env.NODE_ENV": '"production"' },
  outfile: path.join(out, "app.js"),
});

fs.copyFileSync(path.join(root, "client/index.html"), path.join(out, "index.html"));

// Static files served as-is from the site root.
for (const name of ["favicon.svg", "manifest.webmanifest", "robots.txt", "sitemap.xml", "404.html"]) {
  fs.copyFileSync(path.join(root, "client", name), path.join(out, name));
}

const css = fs.readFileSync(path.join(root, "client/src/theme.css"), "utf8")
  .replace('@import "tailwindcss";', '@import "tailwindcss" source(none);\n@source "./client/src";');
const tailwindCli = fileURLToPath(
  new URL("dist/index.mjs", import.meta.resolve("@tailwindcss/cli/package.json")),
);
execFileSync(process.execPath, [tailwindCli, "-i", "-", "-o", path.join(out, "app.css"), "--minify"],
  { input: css, cwd: root });

// Screenshot, also served at /screenshot.png on the live site.
const shotPng = path.join(root, "docs/screenshot.png");
if (fs.existsSync(shotPng)) fs.copyFileSync(shotPng, path.join(out, "screenshot.png"));

console.log("Built public/ (index.html, app.js, app.css, screenshot.png)");
