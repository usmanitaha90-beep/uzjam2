import assert from "node:assert/strict";
import test from "node:test";

import {
  BASIC_TONE_CONTROLS,
  DEFAULT_PREFERENCES,
  type LocalLibraryTrack,
  type UzjamProfile,
} from "../src/types/uzjam.ts";
import {
  applyClippingPolicy,
  applyLimiterToggle,
  computeBrowserAnalysis,
  createBankFilters,
  createDefaultProfile,
  exportAutoEqText,
  inferBankLayout,
  loadBrowserWorkspace,
  normalizeAndValidateProfile,
  parseAndValidateImportedProfileJson,
  parseAutoEqText,
  saveBrowserWorkspace,
  STUDIO_STORAGE_KEYS,
} from "../src/state/profileValidation.ts";
import { createDefaultBrowserWorkspace } from "../src/state/browserDefaults.ts";
import {
  matchExistingTrackForReconnect,
  verifyTabCaptureTrackSettings,
} from "../src/audio/browserAudioHost.ts";
import {
  getModuleRouteLimitation,
  ROUTE_CAPABILITY_MATRIX,
} from "../src/state/routeCapabilities.ts";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length(): number {
    return this.map.size;
  }
  clear(): void {
    this.map.clear();
  }
  getItem(key: string): string | null {
    return this.map.has(key) ? this.map.get(key)! : null;
  }
  key(index: number): string | null {
    return Array.from(this.map.keys())[index] ?? null;
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  setItem(key: string, value: string): void {
    this.map.set(key, String(value));
  }
}

test("defaults fresh sessions to light mode while preserving explicit user theme choice", () => {
  assert.equal(DEFAULT_PREFERENCES.theme, "light-studio");

  const storage = new MemoryStorage();
  const ws = createDefaultBrowserWorkspace();
  ws.preferences.theme = "reference-studio";
  saveBrowserWorkspace(storage, {
    workspaceVersion: 2,
    activeProfile: createDefaultProfile(),
    bundle: ws,
    library: [],
  });

  const loaded = loadBrowserWorkspace(storage);
  assert.equal(loaded.recovery.recovered, false);
  assert.equal(loaded.workspace?.bundle.preferences.theme, "reference-studio");
});

test("exposes all six requested Basic musical tone controls with shared engine Smooth parity", async () => {
  const labels = BASIC_TONE_CONTROLS.map((c) => c.label);
  assert.deepEqual(labels, [
    "SUB-BASS",
    "PUNCH",
    "WARMTH",
    "VOCAL FOCUS",
    "TREBLE ENERGY",
    "AIR",
  ]);

  const prof = createDefaultProfile();
  prof.dsp.clippingPolicy = "smooth";
  prof.dsp.headroomMode = "manual";
  prof.dsp.manualHeadroomDb = 3.0;
  prof.dsp.chain.graphicEq.enabled = true;
  prof.dsp.chain.graphicEq.subBassDb = 8.0;
  prof.dsp.chain.graphicEq.punchDb = 6.0;
  prof.dsp.chain.graphicEq.warmthDb = -2.0;
  prof.dsp.chain.graphicEq.vocalFocusDb = 5.0;
  prof.dsp.chain.graphicEq.trebleEnergyDb = 4.0;
  prof.dsp.chain.graphicEq.airDb = 5.0;

  const res = await computeBrowserAnalysis(prof, 48000, 240, null);
  assert.ok(res.analysis.headroom.smoothingFactor < 0.85);
  assert.ok(res.analysis.headroom.effectiveCurvePeakDb <= 3.05);
});

test("supports explicit 10/15/30-band Advanced layouts and preserves bankLayout across save/load", () => {
  for (const layout of [10, 15, 30] as const) {
    const filters = createBankFilters(layout);
    assert.equal(filters.length, layout);
    const prof = createDefaultProfile();
    prof.dsp.bankLayout = layout;
    prof.filters = filters;

    const roundtripped = normalizeAndValidateProfile(JSON.parse(JSON.stringify(prof)));
    assert.equal(roundtripped.dsp.bankLayout, layout);
    assert.equal(inferBankLayout(roundtripped), layout);
    assert.equal(roundtripped.filters.length, layout);
  }
});

test("Allow clipping clears automatic headroom AND active limiter; enabling limiter updates policy cleanly", () => {
  const prof = createDefaultProfile();
  prof.dsp.limiterEnabled = true;
  prof.dsp.headroomMode = "auto";
  prof.dsp.clippingPolicy = "auto";

  const allow = applyClippingPolicy(prof, "allowClipping");
  assert.equal(allow.dsp.clippingPolicy, "allowClipping");
  assert.equal(allow.dsp.headroomMode, "off");
  assert.equal(allow.dsp.limiterEnabled, false);

  const relimited = applyLimiterToggle(allow, true);
  assert.equal(relimited.policyUpdated, true);
  assert.equal(relimited.profile.dsp.limiterEnabled, true);
  assert.equal(relimited.profile.dsp.clippingPolicy, "curve");
  assert.equal(relimited.profile.dsp.headroomMode, "manual");
});

test("migrates legacy v1 profiles without dsp.chain losslessly and preserves all filter kinds & unclamped values", () => {
  const legacyV1 = {
    schemaVersion: 1,
    id: "legacy-profile",
    name: "Legacy V1 Complex",
    filters: [
      { id: "f1", enabled: false, kind: "lowPass", frequencyHz: 14000, gainDb: 0, q: 0.707, channel: "left" },
      { id: "f2", enabled: true, kind: "notch", frequencyHz: 6200, gainDb: 0, q: 8.5, channel: "right" },
      { id: "f3", enabled: true, kind: "bandPass", frequencyHz: 1200, gainDb: 0, q: 2.0, channel: "stereo" },
      { id: "f4", enabled: true, kind: "allPass", frequencyHz: 500, gainDb: 0, q: 1.0, channel: "stereo" },
      { id: "f5", enabled: true, kind: "peak", frequencyHz: 80, gainDb: 28.5, q: 1.2, channel: "stereo" },
    ],
    dsp: {
      enabled: false,
      preampDb: -26.5,
      headroomMode: "manual",
      manualHeadroomDb: 4.5,
      safetyMarginDb: 0.5,
      clippingPolicy: "curve",
      limiterEnabled: true,
    },
    target: { id: "harman-oe-2018", name: "Harman OE", correctionStrength: 0.8 },
    deviceBinding: { headphoneId: "hp-hifiman-he1000-stealth", outputDeviceId: "usb-dac-1" },
    metadata: {
      createdAtUtc: "2026-10-01T00:00:00Z",
      modifiedAtUtc: "2026-10-02T00:00:00Z",
      source: "legacy-v1-test",
    },
  };

  const imported = parseAndValidateImportedProfileJson(JSON.stringify(legacyV1));
  assert.equal(imported.dsp.enabled, false);
  assert.equal(imported.dsp.preampDb, -26.5);
  assert.equal(imported.filters.length, 5);
  assert.equal(imported.filters[0]!.kind, "lowPass");
  assert.equal(imported.filters[0]!.enabled, false);
  assert.equal(imported.filters[0]!.channel, "left");
  assert.equal(imported.filters[1]!.kind, "notch");
  assert.equal(imported.filters[2]!.kind, "bandPass");
  assert.equal(imported.filters[3]!.kind, "allPass");
  assert.equal(imported.filters[4]!.gainDb, 28.5);
  assert.equal(imported.target?.id, "harman-oe-2018");
  assert.equal(imported.deviceBinding?.outputDeviceId, "usb-dac-1");
  assert.ok(imported.dsp.chain, "normalized profile must include canonical dsp.chain");
  assert.equal(imported.dsp.chain.graphicEq.enabled, false);
});

test("rejects malformed JSON, schemaVersion 999, duplicate filter IDs, and recovers valid backup", () => {
  assert.throws(() => parseAndValidateImportedProfileJson("{not-json"));
  assert.throws(() =>
    parseAndValidateImportedProfileJson(JSON.stringify({ schemaVersion: 999, filters: [] })),
  );
  const badDup = createDefaultProfile();
  badDup.filters = [
    { id: "dup", enabled: true, kind: "peak", frequencyHz: 100, gainDb: 2, q: 1, channel: "stereo" },
    { id: "dup", enabled: true, kind: "peak", frequencyHz: 200, gainDb: 2, q: 1, channel: "stereo" },
  ];
  assert.throws(() => parseAndValidateImportedProfileJson(JSON.stringify(badDup)));

  // Corrupt primary workspace must fall back to backup cleanly
  const storage = new MemoryStorage();
  const ws = createDefaultBrowserWorkspace();
  const validA = createDefaultProfile();
  validA.name = "Saved Good Profile";
  saveBrowserWorkspace(storage, {
    workspaceVersion: 2,
    activeProfile: validA,
    bundle: ws,
    library: [],
  });
  const validB = createDefaultProfile();
  validB.name = "Newer Good Profile";
  saveBrowserWorkspace(storage, {
    workspaceVersion: 2,
    activeProfile: validB,
    bundle: ws,
    library: [],
  });
  // Corrupt primary with schemaVersion 999
  storage.setItem(
    STUDIO_STORAGE_KEYS.primary,
    JSON.stringify({ workspaceVersion: 2, activeProfile: { schemaVersion: 999 } }),
  );

  const recovered = loadBrowserWorkspace(storage);
  assert.equal(recovered.recovery.recovered, true);
  assert.equal(recovered.recovery.source, "backup");
  assert.equal(recovered.workspace?.activeProfile.name, "Saved Good Profile");
});

test("reconnects existing local file tracks without duplication and enforces strict tab-capture settings", () => {
  const existing: LocalLibraryTrack[] = [
    {
      id: "trk-1",
      fileName: "reference-track.flac",
      sizeBytes: 12345678,
      lastModified: 1700000000000,
      mimeType: "audio/flac",
      title: "Reference Track",
      artist: "Studio Test",
      album: "Master",
      durationSec: 210,
      playable: false,
      needsReconnect: true,
    },
  ];
  const matched = matchExistingTrackForReconnect(existing, {
    name: "reference-track.flac",
    size: 12345678,
    lastModified: 1700000000000,
  });
  assert.equal(matched?.id, "trk-1");

  assert.equal(verifyTabCaptureTrackSettings({}).ok, false);
  assert.equal(
    verifyTabCaptureTrackSettings({ suppressLocalAudioPlayback: false, displaySurface: "browser" }).ok,
    false,
  );
  assert.equal(
    verifyTabCaptureTrackSettings({ suppressLocalAudioPlayback: true, displaySurface: "monitor" }).ok,
    false,
  );
  assert.equal(
    verifyTabCaptureTrackSettings({ suppressLocalAudioPlayback: true, displaySurface: "browser" }).ok,
    true,
  );
});

test("scans full digital bandwidth at non-48kHz rates and roundtrips APO text with Solo/Bypass", async () => {
  const prof: UzjamProfile = createDefaultProfile();
  prof.filters = [
    {
      id: "shelf-20k",
      enabled: true,
      kind: "highShelf",
      frequencyHz: 18000,
      gainDb: 18,
      q: 0.707,
      channel: "stereo",
    },
  ];
  const at44 = await computeBrowserAnalysis(prof, 44100, 120, null);
  assert.ok(at44.analysis.headroom.appliedHeadroomDb >= 17.5);
  assert.equal(at44.analysis.headroom.predictedOverDb, 0);

  const at96 = await computeBrowserAnalysis(prof, 96000, 120, null);
  assert.ok(at96.analysis.headroom.appliedHeadroomDb >= 18.0);

  const apo = exportAutoEqText(prof, at44.analysis.headroom.effectivePreampDb, 1, null, null);
  const parsed = parseAutoEqText(apo, "Roundtrip");
  assert.equal(parsed.filters.length, 1);
  assert.equal(parsed.filters[0]!.kind, "highShelf");

  // Route capability matrix covers all 5 routes & flags unsupported rack stages honestly
  assert.ok(ROUTE_CAPABILITY_MATRIX.length >= 8);
  assert.equal(getModuleRouteLimitation("crossfeed", "wasapi"), null);
  assert.ok(getModuleRouteLimitation("crossfeed", "equalizer-apo"));
  assert.ok(getModuleRouteLimitation("limiter", "equalizer-apo"));
  assert.ok(getModuleRouteLimitation("compressor", "native-apo"));
  assert.ok(getModuleRouteLimitation("convolution", "browser"));
});
