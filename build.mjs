// Builds the app into dist/: one script, the PDF.js worker, the page and its files.
import { build } from "esbuild";
import { cpSync, mkdirSync, rmSync } from "node:fs";

rmSync("dist", { recursive: true, force: true });
mkdirSync("dist");
await build({
  entryPoints: ["src/main.ts"],
  outfile: "dist/app.js",
  bundle: true,
  format: "esm",
  target: ["safari16"],
  minify: true,
  sourcemap: true,
  logLevel: "warning",
});
cpSync(
  "node_modules/pdfjs-dist/build/pdf.worker.min.mjs",
  "dist/pdf.worker.min.mjs",
);
cpSync("index.html", "dist/index.html");
cpSync("public", "dist", { recursive: true });
console.log("Built dist/");
