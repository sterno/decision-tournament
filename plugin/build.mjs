/** Bundles the plugin's code into plugin/scripts, so people who install it need only Node. Run with `npm run build:plugin`. */
import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";

const common = { bundle: true, legalComments: "none", metafile: true, logLevel: "warning", absWorkingDir: import.meta.dirname };
const built = await Promise.all([
  build({ ...common, entryPoints: ["src/cli.ts"], outfile: "scripts/decide.mjs", platform: "node", format: "esm", target: "node20" }),
  build({ ...common, entryPoints: ["src/engine.ts"], outfile: "scripts/engine.js", format: "iife", globalName: "Engine", target: "es2022" }),
  build({ ...common, entryPoints: ["src/page.tsx"], outfile: "scripts/page.js", format: "iife", target: "es2022", minify: true, loader: { ".woff2": "dataurl" }, jsx: "automatic", define: { "process.env.NODE_ENV": '"production"' } }),
]);

// The bundles contain these packages' code, so their license notices ship with it.
const packages = new Set(
  built.flatMap((b) => Object.values(b.metafile.outputs).flatMap((o) => Object.entries(o.inputs)))
    .filter(([, i]) => i.bytesInOutput > 0)
    .flatMap(([file]) => file.match(/^.*node_modules\/(?:@[^/]+\/)?[^/]+/)?.[0] ?? []),
);
const notices = [...packages].sort().map((dir) => {
  const full = path.join(import.meta.dirname, dir);
  return `${dir.split("node_modules/").at(-1)}\n\n${fs.readFileSync(path.join(full, "LICENSE"), "utf8").trim()}\n`;
});
fs.writeFileSync(path.join(import.meta.dirname, "scripts/THIRD-PARTY-LICENSES.txt"), notices.join("\n---\n\n"));
