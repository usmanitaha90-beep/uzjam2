import { build } from "esbuild";
import { copyFile } from "node:fs/promises";

await build({ entryPoints: ["apps/web/src/app.js"], bundle: true, format: "iife", platform: "browser", target: "es2020", minifyWhitespace: true, legalComments: "external", sourcemap: true, sourcesContent: true, outfile: "dist/app.js" });
await copyFile("apps/web/src/audio/limiter-worklet.js", "dist/limiter-worklet.js");
