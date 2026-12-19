import {
  DEFAULT_PREFERENCES,
  type EqFilter,
  type FilterKind,
  type HeadphoneModel,
  type PresetEntry,
  type TargetCurve,
  type WorkspaceBundle,
} from "../types/uzjam";
import { createDefaultChain } from "./profileValidation";

function flt(id: string, kind: FilterKind, frequencyHz: number, gainDb: number, q: number): EqFilter {
  return {
    id,
    enabled: true,
    kind,
    frequencyHz,
    gainDb,
    q,
    channel: "stereo",
    slopeDbPerOct: null,
  };
}

function makePreset(
  id: string,
  name: string,
  category: string,
  description: string,
  bandsDb: number[],
  filters: EqFilter[],
): PresetEntry {
  const chain = createDefaultChain();
  const hasGeq = bandsDb.some((v) => Math.abs(v) > 1e-4);
  chain.graphicEq = {
    ...chain.graphicEq,
    enabled: hasGeq,
    bandsDb: [...bandsDb],
  };

  return {
    id,
    name,
    category,
    description,
    isBuiltin: true,
    isFavorite:
      id === "builtin-reference" || id === "builtin-deep-bass" || id === "builtin-vocal-clarity",
    profile: {
      schemaVersion: 1,
      id,
      name,
      filters,
      dsp: {
        enabled: true,
        preampDb: 0,
        manualHeadroomDb: 0,
        headroomMode: "auto",
        safetyMarginDb: 0.3,
        clippingPolicy: "auto",
        limiterEnabled: false,
        bankLayout: 10,
        chain,
      },
      target: null,
      deviceBinding: null,
      metadata: {
        createdAtUtc: "2026-12-16T00:00:00Z",
        modifiedAtUtc: "2026-12-16T00:00:00Z",
        source: "uzjam-2.0-builtin",
      },
    },
  };
}

export function createBuiltinPresets(): PresetEntry[] {
  return [
    makePreset(
      "builtin-reference",
      "Reference",
      "Studio",
      "Mathematically flat 0.0 dB reference chain with transparent auto-headroom.",
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [],
    ),
    makePreset(
      "builtin-deep-bass",
      "Deep Bass",
      "Bass",
      "Sub-bass extension and tactile punch without clouding midrange clarity.",
      [4.5, 3.8, 1.5, -0.5, 0, 0, 0.5, 1, 0.8, 0.5],
      [
        flt("db-1", "lowShelf", 75, 4.5, 0.71),
        flt("db-2", "peak", 240, -1, 1.2),
        flt("db-3", "highShelf", 10000, 0.8, 0.71),
      ],
    ),
    makePreset(
      "builtin-basshead",
      "Basshead",
      "Bass",
      "High-impact sub and mid-bass shelf calibrated with automatic headroom protection.",
      [7.5, 6.8, 3.5, 0.5, -1, -0.5, 0.5, 1.5, 2, 1.5],
      [
        flt("bh-1", "lowShelf", 95, 7, 0.71),
        flt("bh-2", "peak", 55, 2.5, 1.1),
        flt("bh-3", "peak", 320, -1.5, 1.1),
        flt("bh-4", "highShelf", 9000, 1.5, 0.71),
      ],
    ),
    makePreset(
      "builtin-hip-hop",
      "Hip Hop",
      "Genre",
      "Deep 808 sub weight, crisp snare transient snap, and forward vocal articulation.",
      [5.5, 4.5, 1.8, -0.8, -0.5, 0.8, 2, 1.8, 1.2, 1.5],
      [
        flt("hh-1", "lowShelf", 80, 5.2, 0.71),
        flt("hh-2", "peak", 280, -1.2, 1.3),
        flt("hh-3", "peak", 2600, 1.8, 1.4),
        flt("hh-4", "highShelf", 11000, 1.5, 0.71),
      ],
    ),
    makePreset(
      "builtin-bollywood",
      "Bollywood",
      "Genre",
      "Rich dhol/tabla low-end warmth, lush expressive lead vocals, and airy strings.",
      [4, 3.2, 1.5, 0.8, 0.5, 1.5, 2.8, 1.6, 1.8, 2.2],
      [
        flt("bw-1", "lowShelf", 90, 3.8, 0.71),
        flt("bw-2", "peak", 2200, 2.4, 1.2),
        flt("bw-3", "peak", 5500, -0.8, 2.2),
        flt("bw-4", "highShelf", 10500, 2.2, 0.71),
      ],
    ),
    makePreset(
      "builtin-vocal-clarity",
      "Vocal Clarity",
      "Vocal",
      "Tightens low-frequency rumble and brings vocals forward with controlled sibilance.",
      [-2, -1, -0.5, 0.5, 1.8, 2.8, 3.4, 2, 0.5, 0.8],
      [
        flt("vc-1", "highPass", 45, 0, 0.71),
        flt("vc-2", "peak", 240, -1.5, 1.1),
        flt("vc-3", "peak", 2500, 3.2, 1.15),
        flt("vc-4", "peak", 6800, -1.2, 3),
      ],
    ),
    makePreset(
      "builtin-warm-analog",
      "Warm Analog",
      "Studio",
      "Vintage tube-console warmth with gentle upper-mid body and silky treble roll-off.",
      [2.2, 2.8, 2.2, 1.4, 0.4, -0.3, -0.8, -1.4, -2, -2.5],
      [
        flt("wa-1", "lowShelf", 140, 2.5, 0.71),
        flt("wa-2", "peak", 280, 1.2, 0.9),
        flt("wa-3", "highShelf", 6500, -2.2, 0.71),
      ],
    ),
    makePreset(
      "builtin-gaming",
      "Gaming",
      "Gaming",
      "Reduces muddy explosion bloat while emphasizing footsteps, reloads, and spatial cues.",
      [1, -1, -2.2, -1.5, 0.5, 1.8, 3.2, 3.8, 2.2, 1],
      [
        flt("gm-1", "peak", 150, -2.5, 1.1),
        flt("gm-2", "peak", 2800, 3, 1.3),
        flt("gm-3", "peak", 5200, 2.5, 1.5),
        flt("gm-4", "lowShelf", 50, 1.8, 0.71),
      ],
    ),
    makePreset(
      "builtin-cinema",
      "Cinema",
      "Cinema",
      "Wide theatrical LFE sub extension, clear dialogue intelligibility, and open room air.",
      [5, 3.5, 1, -0.5, 0.8, 2.2, 2.5, 1.2, 1.5, 2],
      [
        flt("cn-1", "lowShelf", 65, 4.8, 0.71),
        flt("cn-2", "peak", 2000, 2.2, 1.2),
        flt("cn-3", "highShelf", 9500, 1.8, 0.71),
      ],
    ),
    makePreset(
      "builtin-podcast",
      "Podcast",
      "Vocal",
      "Removes HVAC/desk rumble and maximizes spoken-word clarity and listening comfort.",
      [-6, -3.5, -1.5, 0.5, 1.5, 2.5, 3, 1.5, -0.5, -1.5],
      [
        flt("pd-1", "highPass", 75, 0, 0.71),
        flt("pd-2", "peak", 220, -2, 1.2),
        flt("pd-3", "peak", 3000, 2.8, 1.3),
        flt("pd-4", "peak", 7200, -1.8, 3.5),
      ],
    ),
    makePreset(
      "builtin-late-night",
      "Late Night",
      "Listening",
      "Low-volume Fletcher-Munson contour: gentle bass and treble fullness at quiet levels.",
      [3.5, 2.8, 1.2, 0, -0.5, 0, 0.8, 1.5, 2.2, 2.5],
      [flt("ln-1", "lowShelf", 110, 3.5, 0.71), flt("ln-2", "highShelf", 7500, 2.4, 0.71)],
    ),
    makePreset(
      "builtin-acoustic",
      "Acoustic",
      "Genre",
      "Natural timbre for strings, piano, jazz, and live recordings with airy hall sheen.",
      [1, 1.5, 1.2, 0.6, 0.2, 0.8, 1.6, 2, 2.2, 2],
      [
        flt("ac-1", "lowShelf", 100, 1.2, 0.71),
        flt("ac-2", "peak", 3200, 1.5, 1.1),
        flt("ac-3", "highShelf", 10000, 2, 0.71),
      ],
    ),
    makePreset(
      "builtin-custom",
      "Custom",
      "Custom",
      "Clean starting slot for your own custom graphic and parametric tuning.",
      [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
      [],
    ),
  ];
}

export function createBuiltinTargets(): TargetCurve[] {
  return [
    {
      id: "harman-oe-2018",
      name: "Harman Over-Ear (2018)",
      category: "Over-Ear",
      description: "Widely adopted over-ear preference target with gentle sub-bass warmth and smooth ear-gain.",
      source: "Published Harman AE/OE 2018 reference curve",
      isCustom: false,
      points: [
        { frequencyHz: 20, db: 5.5 },
        { frequencyHz: 60, db: 5.2 },
        { frequencyHz: 150, db: 2.0 },
        { frequencyHz: 400, db: 0.0 },
        { frequencyHz: 1000, db: 0.0 },
        { frequencyHz: 3000, db: 7.0 },
        { frequencyHz: 6000, db: 3.0 },
        { frequencyHz: 10000, db: -1.5 },
        { frequencyHz: 16000, db: -5.0 },
        { frequencyHz: 20000, db: -7.5 },
      ],
    },
    {
      id: "harman-ie-2019",
      name: "Harman In-Ear (2019)",
      category: "In-Ear",
      description: "In-ear preference target with deeper bass shelf and articulated upper midrange.",
      source: "Published Harman IE 2019 reference curve",
      isCustom: false,
      points: [
        { frequencyHz: 20, db: 8.5 },
        { frequencyHz: 60, db: 7.5 },
        { frequencyHz: 150, db: 2.5 },
        { frequencyHz: 400, db: 0.0 },
        { frequencyHz: 1000, db: 0.0 },
        { frequencyHz: 3000, db: 8.8 },
        { frequencyHz: 6000, db: 3.5 },
        { frequencyHz: 10000, db: -2.0 },
        { frequencyHz: 16000, db: -6.0 },
        { frequencyHz: 20000, db: -8.5 },
      ],
    },
    {
      id: "diffuse-field",
      name: "Diffuse Field (DF)",
      category: "Reference",
      description: "Classic acoustic diffuse-field reference curve without bass shelf elevation.",
      source: "ISO/IEC diffuse-field acoustic reference",
      isCustom: false,
      points: [
        { frequencyHz: 20, db: 0.0 },
        { frequencyHz: 100, db: 0.0 },
        { frequencyHz: 400, db: 0.0 },
        { frequencyHz: 1000, db: 0.0 },
        { frequencyHz: 3000, db: 10.5 },
        { frequencyHz: 6000, db: 5.5 },
        { frequencyHz: 10000, db: 2.0 },
        { frequencyHz: 16000, db: -2.0 },
        { frequencyHz: 20000, db: -4.0 },
      ],
    },
    {
      id: "flat-reference",
      name: "Flat Reference (0 dB)",
      category: "Studio",
      description: "Mathematically flat 0.0 dB relative target for neutral EQ overlays.",
      source: "Mathematical 0 dB reference",
      isCustom: false,
      points: [
        { frequencyHz: 20, db: 0 },
        { frequencyHz: 1000, db: 0 },
        { frequencyHz: 20000, db: 0 },
      ],
    },
    {
      id: "bass-enhanced",
      name: "Bass-Enhanced Preference",
      category: "Preference",
      description: "Harman-inspired contour with +3.5 dB extra sub-bass weight below 100 Hz.",
      source: "UZjam bass-enhanced preference curve",
      isCustom: false,
      points: [
        { frequencyHz: 20, db: 9.0 },
        { frequencyHz: 60, db: 8.5 },
        { frequencyHz: 150, db: 3.2 },
        { frequencyHz: 400, db: 0.0 },
        { frequencyHz: 1000, db: 0.0 },
        { frequencyHz: 3000, db: 7.0 },
        { frequencyHz: 6000, db: 3.0 },
        { frequencyHz: 10000, db: -1.5 },
        { frequencyHz: 20000, db: -7.5 },
      ],
    },
  ];
}

export function createBuiltinHeadphones(): HeadphoneModel[] {
  const defaultPresets = [
    "builtin-reference",
    "builtin-deep-bass",
    "builtin-vocal-clarity",
    "builtin-gaming",
  ];
  const makeHp = (
    id: string,
    brand: string,
    model: string,
    formFactor: string,
    driverType: string,
    impedanceOhms: number | null,
  ): HeadphoneModel => ({
    id,
    brand,
    model,
    formFactor,
    driverType,
    impedanceOhms,
    notes: "Compatibility profile ready. Import verified FR CSV/TXT or AutoEQ file to attach measurements.",
    measurement: null,
    linkedOutputDeviceId: null,
    preferredTargetId: "harman-oe-2018",
    presetIds: [...defaultPresets],
    activePresetId: "builtin-reference",
  });

  return [
    makeHp("hp-hifiman-ananda-nano", "HIFIMAN", "Ananda Nano", "Open-Back Over-Ear", "Planar Magnetic", 14),
    makeHp("hp-hifiman-edition-xs", "HIFIMAN", "Edition XS", "Open-Back Over-Ear", "Planar Magnetic", 18),
    makeHp("hp-hifiman-arya-stealth", "HIFIMAN", "Arya Stealth", "Open-Back Over-Ear", "Planar Magnetic", 32),
    makeHp("hp-hifiman-he1000-stealth", "HIFIMAN", "HE1000 Stealth", "Open-Back Over-Ear", "Planar Magnetic", 32),
    makeHp("hp-asus-rog-kithara", "ASUS ROG", "Kithara", "Gaming Headset", "Dynamic", 32),
    makeHp("hp-sennheiser-momentum-4", "Sennheiser", "Momentum 4", "Closed-Back Wireless", "Dynamic (42mm)", 60),
    makeHp("hp-focal-elegia", "Focal", "Elegia", "Closed-Back Over-Ear", "M-Dome Dynamic", 35),
    makeHp("hp-fiio-jt9", "FiiO", "JT9", "Over-Ear", "Dynamic", 32),
  ];
}

export function createDefaultBrowserWorkspace(): WorkspaceBundle {
  return {
    presets: createBuiltinPresets(),
    headphones: createBuiltinHeadphones(),
    targets: createBuiltinTargets(),
    deviceBindings: [],
    dashboardLayouts: [],
    preferences: { ...DEFAULT_PREFERENCES, firstRunCompleted: true },
  };
}
