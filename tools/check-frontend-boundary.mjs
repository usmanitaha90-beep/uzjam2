import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const forbidden = [
  "rbjCoefficients",
  "coefficientMagnitudeDb",
  "responseAt",
  "responseSeries",
  "rawCurvePeak",
  "smoothingFactor(",
  "derivedSafety",
];

// 1. Legacy apps/web boundary check
const webSource = await readFile(path.join(ROOT, "apps/web/src/app.js"), "utf8");
for (const name of forbidden) {
  assert.equal(webSource.includes(name), false, `apps/web owns forbidden DSP helper: ${name}`);
}
assert.match(webSource, /BrowserUzjamEngineClient/);
assert.match(webSource, /analysis\.effectiveResponse/);
assert.match(webSource, /\.headroom/);

// 2. Shipped React frontend (apps/studio) boundary check
async function collectSourceFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectSourceFiles(full)));
    } else if (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) {
      files.push(full);
    }
  }
  return files;
}

const studioDir = path.join(ROOT, "apps/studio/src");
const studioFiles = await collectSourceFiles(studioDir);
assert.ok(studioFiles.length > 0, "apps/studio/src must contain TypeScript source files");

let usesEngineClient = false;
let readsEffectiveResponse = false;
let readsHeadroom = false;

for (const file of studioFiles) {
  const src = await readFile(file, "utf8");
  const rel = path.relative(ROOT, file);
  for (const name of forbidden) {
    assert.equal(src.includes(name), false, `${rel} owns forbidden DSP helper: ${name}`);
  }
  if (src.includes("BrowserUzjamEngineClient")) usesEngineClient = true;
  if (src.includes("effectiveResponse")) readsEffectiveResponse = true;
  if (src.includes(".headroom")) readsHeadroom = true;
}

assert.equal(
  usesEngineClient,
  true,
  "apps/studio must delegate browser DSP analysis to BrowserUzjamEngineClient",
);
assert.equal(readsEffectiveResponse, true, "apps/studio must consume engine effectiveResponse");
assert.equal(readsHeadroom, true, "apps/studio must consume engine headroom analysis");

console.log(
  `Frontend boundary check passed across apps/web and ${studioFiles.length} apps/studio source files: response and headroom are engine-owned.`,
);
