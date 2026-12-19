import React, { useMemo, useState } from "react";
import {
  AlertTriangle,
  Copy,
  Download,
  FileUp,
  Info,
  Plus,
  Power,
  Redo2,
  RotateCcw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
  Undo2,
  X,
  ZoomIn,
} from "lucide-react";
import { bridge } from "../api/bridge";
import { ParametricGraph } from "../components/ParametricGraph";
import { RotaryKnob } from "../components/RotaryKnob";
import { StudioFader } from "../components/StudioFader";
import {
  applyClippingPolicy,
  applyLimiterToggle,
  createBankFilters,
  inferBankLayout,
  normalizeAndValidateProfile,
  parseAndValidateImportedProfileJson,
} from "../state/profileValidation";
import { useUzjam } from "../state/useUzjamStore";
import {
  BASIC_TONE_CONTROLS,
  GRAPHIC_EQ_FREQUENCIES,
  type AdvancedBankLayout,
  type ChannelMode,
  type ClippingPolicy,
  type EqFilter,
  type FilterKind,
  type PresetEntry,
  type SmoothingMode,
  type UzjamProfile,
} from "../types/uzjam";

const BAND_LABELS = ["31.5", "63", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];
const MAX_PARAMETRIC_FILTERS = 64;

const FILTER_DESCRIPTIONS: Record<FilterKind, string> = {
  peak: "Bell / Peak — boosts or cuts symmetrically around center frequency (Q controls width).",
  lowShelf: "Low Shelf — lifts or attenuates all frequencies below the corner frequency.",
  highShelf: "High Shelf — lifts or attenuates all frequencies above the corner frequency.",
  lowPass: "Low Pass — passes lows and rolls off highs above cutoff (12–48 dB/oct).",
  highPass: "High Pass — passes highs and rolls off lows below cutoff (12–48 dB/oct).",
  notch: "Notch — surgical deep cut at a narrow resonance frequency.",
  bandPass: "Band Pass — isolates a frequency band around the center frequency.",
  allPass: "All Pass — shifts phase around center frequency with flat 0 dB amplitude.",
};

const POLICY_INFO: Record<ClippingPolicy, { label: string; summary: string }> = {
  auto: {
    label: "Auto",
    summary:
      "Applies full-bandwidth DC→Nyquist headroom attenuation automatically (Peak + Preamp + Safety Margin) so digital peaks stay below 0 dBFS.",
  },
  smooth: {
    label: "Smooth",
    summary:
      "Peak-smoothing policy: scales down only positive EQ boosts proportionally to fit within your headroom budget while preserving all cuts. Graph and processed audio match identically.",
  },
  curve: {
    label: "Curve",
    summary:
      "Curve-preservation policy: keeps your exact unscaled EQ curve shape and applies your explicit headroom budget rather than scaling individual positive peaks.",
  },
  allowClipping: {
    label: "Allow clipping",
    summary:
      "Unprotected output: disables automatic headroom attenuation and disables the safety limiter. Digital peaks above 0 dBFS will clip.",
  },
};

function fmtFreqShort(hz: number): string {
  return hz >= 1000 ? `${hz >= 10000 ? (hz / 1000).toFixed(0) : Number((hz / 1000).toFixed(1))}k` : `${hz}`;
}

function downloadText(filename: string, text: string, mime = "application/json") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const EqualizerView: React.FC = () => {
  const {
    profile,
    updateProfile,
    replaceProfile,
    analysis,
    presets,
    selectPreset,
    savePresetEntry,
    deletePresetEntry,
    headphones,
    targets,
    preferences,
    updatePreferences,
    visualizer,
    activeSampleRateHz,
    canUndo,
    canRedo,
    undo,
    redo,
    abSlot,
    levelMatchedCompare,
    setLevelMatchedCompare,
    switchAbSlot,
    copyAToB,
    auditionFilterId,
    setAuditionFilterId,
    toggleDspBypass,
    notify,
  } = useUzjam();

  const [mode, setMode] = useState<"basic" | "advanced">("basic");
  const [basicView, setBasicView] = useState<"faders" | "curve">("faders");
  const [advancedView, setAdvancedView] = useState<"both" | "curve" | "faders">("both");
  const [selectedFilterId, setSelectedFilterId] = useState<string | null>(
    profile.filters[0]?.id ?? null,
  );
  const [channelView, setChannelView] = useState<"stereo" | "left" | "right">("stereo");
  const [gainRangeDb, setGainRangeDb] = useState<6 | 12 | 18 | 30>(18);
  const [freqZoom, setFreqZoom] = useState<[number, number]>([20, 20000]);
  const [smoothing, setSmoothing] = useState<SmoothingMode>("none");
  const [showSpectrum, setShowSpectrum] = useState(true);
  const [showStockFr, setShowStockFr] = useState(true);
  const [showTarget, setShowTarget] = useState(true);
  const [showPredicted, setShowPredicted] = useState(true);
  const [showIndividual, setShowIndividual] = useState(true);
  const [showPolicyHelp, setShowPolicyHelp] = useState(false);

  // Dialogs (every Cancel / Close uses type="button" — Audit #26)
  const [saveDialogOpen, setSaveDialogOpen] = useState(false);
  const [saveProfileName, setSaveProfileName] = useState("");
  const [saveCategory, setSaveCategory] = useState("Custom");
  const [clippingConfirmOpen, setClippingConfirmOpen] = useState(false);
  const [pendingBankSwitch, setPendingBankSwitch] = useState<AdvancedBankLayout | null>(null);
  const [previousBankRecovery, setPreviousBankRecovery] = useState<UzjamProfile | null>(null);

  const activeHp = useMemo(
    () => headphones.find((h) => h.id === preferences.activeHeadphoneId) || null,
    [headphones, preferences.activeHeadphoneId],
  );
  const activeTarget = useMemo(
    () =>
      targets.find((t) => t.id === (activeHp?.preferredTargetId || "harman-oe-2018")) ||
      targets[0] ||
      null,
    [targets, activeHp],
  );

  const activePresetEntry = presets.find((p) => p.id === preferences.activePresetId) || null;
  const currentBankLayout = inferBankLayout(profile);
  const selectedFilter =
    profile.filters.find((f) => f.id === selectedFilterId) || profile.filters[0] || null;

  const geq = profile.dsp.chain.graphicEq;
  const routing = profile.dsp.chain.channelRouting;
  const hr = analysis?.analysis.headroom;

  // Detect any active underlying Advanced tuning so Basic mode makes it explicit (Audit #22)
  const underlyingAdvancedFilters = useMemo(
    () =>
      profile.filters.filter(
        (f) =>
          f.enabled &&
          (Math.abs(f.gainDb) > 0.01 ||
            f.kind === "lowPass" ||
            f.kind === "highPass" ||
            f.kind === "notch" ||
            f.kind === "bandPass" ||
            f.kind === "allPass"),
      ),
    [profile.filters],
  );

  const setGraphicBand = (index: number, db: number) => {
    updateProfile((prev) => {
      prev.dsp.chain.graphicEq.enabled = true;
      prev.dsp.chain.graphicEq.bandsDb[index] = db;
      return prev;
    }, true);
  };

  const setToneControl = (
    key: "subBassDb" | "punchDb" | "warmthDb" | "vocalFocusDb" | "trebleEnergyDb" | "airDb",
    db: number,
  ) => {
    updateProfile((prev) => {
      prev.dsp.chain.graphicEq.enabled = true;
      prev.dsp.chain.graphicEq[key] = db;
      return prev;
    }, true);
  };

  const handlePolicySelect = (policy: ClippingPolicy) => {
    if (policy === "allowClipping" && profile.dsp.clippingPolicy !== "allowClipping") {
      setClippingConfirmOpen(true);
      return;
    }
    updateProfile((prev) => applyClippingPolicy(prev, policy), true);
  };

  const confirmAllowClipping = () => {
    updateProfile((prev) => applyClippingPolicy(prev, "allowClipping"), true);
    setClippingConfirmOpen(false);
    notify(
      "Allow clipping enabled: automatic headroom attenuation and 5 ms limiter were cleared.",
      "warn",
    );
  };

  const handleLimiterToggle = (enabled: boolean) => {
    let switchedPolicy = false;
    updateProfile((prev) => {
      const res = applyLimiterToggle(prev, enabled);
      switchedPolicy = res.policyUpdated;
      return res.profile;
    }, true);
    if (switchedPolicy) {
      notify(
        "Limiter enabled: clipping policy updated from Allow clipping to Curve (0 dB manual headroom + 5 ms limiter).",
        "info",
      );
    }
  };

  const resetAllEq = () => {
    updateProfile((prev) => {
      prev.dsp.preampDb = 0;
      prev.dsp.chain.graphicEq = {
        enabled: false,
        bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        subBassDb: 0,
        punchDb: 0,
        warmthDb: 0,
        vocalFocusDb: 0,
        trebleEnergyDb: 0,
        airDb: 0,
      };
      prev.dsp.chain.channelRouting.balance = 0;
      prev.filters = prev.filters.map((f) => ({ ...f, gainDb: 0 }));
      return prev;
    }, true);
    notify("Reset all EQ bands, tone controls, balance, and preamp to 0.0 dB", "info");
  };

  const flattenAdvancedFilters = () => {
    updateProfile((prev) => {
      prev.filters = prev.filters.map((f) =>
        f.kind === "peak" || f.kind === "lowShelf" || f.kind === "highShelf"
          ? { ...f, gainDb: 0 }
          : { ...f, enabled: false },
      );
      return prev;
    }, true);
    notify("Flattened underlying Advanced filters; Basic tone controls preserved.", "info");
  };

  const addFilterAt = (freqHz: number, gainDb: number, kind: FilterKind = "peak") => {
    if (profile.filters.length >= MAX_PARAMETRIC_FILTERS) {
      notify(`Maximum ${MAX_PARAMETRIC_FILTERS} parametric filters reached`, "warn");
      return;
    }
    const id = `peq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const nextFilter: EqFilter = {
      id,
      enabled: true,
      kind,
      frequencyHz: Math.max(1, Math.round(freqHz)),
      gainDb: Number(gainDb.toFixed(2)),
      q: kind === "lowShelf" || kind === "highShelf" ? 0.71 : 1.41,
      channel: "stereo",
      slopeDbPerOct: kind === "lowPass" || kind === "highPass" ? 12 : null,
    };
    updateProfile((prev) => {
      prev.filters.push(nextFilter);
      return prev;
    }, true);
    setSelectedFilterId(id);
  };

  const applyBankLayout = (layout: AdvancedBankLayout) => {
    setPreviousBankRecovery(JSON.parse(JSON.stringify(profile)));
    const bankFilters = createBankFilters(layout);
    updateProfile((prev) => {
      prev.dsp.bankLayout = layout;
      prev.filters = bankFilters;
      return prev;
    }, true);
    setSelectedFilterId(bankFilters[0]?.id ?? null);
    setPendingBankSwitch(null);
    notify(
      `Loaded ${layout}-band Advanced layout (previous tuning preserved for instant recovery).`,
      "safe",
    );
  };

  const requestBankLayout = (layout: AdvancedBankLayout) => {
    if (layout === currentBankLayout && profile.filters.length === layout) return;
    if (underlyingAdvancedFilters.length > 0) {
      setPendingBankSwitch(layout);
    } else {
      applyBankLayout(layout);
    }
  };

  const restorePreviousBank = () => {
    if (!previousBankRecovery) return;
    replaceProfile(previousBankRecovery, true);
    setPreviousBankRecovery(null);
    notify("Restored previous filter bank tuning.", "safe");
  };

  const updateFilterById = (id: string, patch: Partial<EqFilter>, commit = true) => {
    updateProfile((prev) => {
      prev.filters = prev.filters.map((f) => (f.id === id ? { ...f, ...patch } : f));
      return prev;
    }, commit);
  };

  const deleteFilterById = (id: string) => {
    updateProfile((prev) => {
      prev.filters = prev.filters.filter((f) => f.id !== id);
      return prev;
    }, true);
    if (auditionFilterId === id) setAuditionFilterId(null);
    if (selectedFilterId === id) setSelectedFilterId(null);
  };

  // Profile Dock Actions right inside EQ Studio
  const handleQuickSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    const name = saveProfileName.trim();
    if (!name) return;
    const id = `user-${Date.now().toString(36)}`;
    const copy = normalizeAndValidateProfile({
      ...JSON.parse(JSON.stringify(profile)),
      id,
      name,
    });
    const entry: PresetEntry = {
      id,
      name,
      category: saveCategory,
      description: `Saved from EQ Studio (${copy.filters.length} filters, ${inferBankLayout(copy)}-band layout)`,
      isBuiltin: false,
      isFavorite: false,
      profile: copy,
    };
    await savePresetEntry(entry);
    updatePreferences({ activePresetId: id });
    replaceProfile(copy, false);
    setSaveDialogOpen(false);
    setSaveProfileName("");
    notify(`Saved profile "${name}"`, "safe");
  };

  const handleDuplicateActiveProfile = async () => {
    const id = `dup-${Date.now().toString(36)}`;
    const dupName = `${profile.name} (Copy)`;
    const copy = normalizeAndValidateProfile({
      ...JSON.parse(JSON.stringify(profile)),
      id,
      name: dupName,
    });
    await savePresetEntry({
      id,
      name: dupName,
      category: activePresetEntry?.category || "Custom",
      description: `Duplicated from "${profile.name}"`,
      isBuiltin: false,
      isFavorite: false,
      profile: copy,
    });
    updatePreferences({ activePresetId: id });
    replaceProfile(copy, true);
    notify(`Duplicated profile as "${dupName}"`, "safe");
  };

  const handleStudioImport = async (file: File) => {
    try {
      const text = await file.text();
      const rawProfile = file.name.toLowerCase().endsWith(".json")
        ? parseAndValidateImportedProfileJson(text)
        : normalizeAndValidateProfile(
            await bridge.parseAutoEq(text, file.name.replace(/\.[^.]+$/, "")),
          );
      const id = `imp-${Date.now().toString(36)}`;
      const normalized = normalizeAndValidateProfile({
        ...rawProfile,
        id,
        name: rawProfile.name || file.name.replace(/\.[^.]+$/, ""),
      });
      await savePresetEntry({
        id,
        name: normalized.name,
        category: "Imported",
        description: `Imported into EQ Studio from ${file.name}`,
        isBuiltin: false,
        isFavorite: false,
        profile: normalized,
      });
      replaceProfile(normalized, true);
      updatePreferences({ activePresetId: id });
      notify(`Imported & activated "${normalized.name}"`, "safe");
    } catch (err) {
      notify(`Import rejected (current tuning preserved): ${String(err)}`, "danger");
    }
  };

  const builtinPresets = presets.filter((p) => p.isBuiltin);
  const limiterStatusLabel =
    profile.dsp.clippingPolicy === "allowClipping" || profile.dsp.headroomMode === "off"
      ? "OFF (ALLOW CLIPPING)"
      : profile.dsp.limiterEnabled
        ? `ON (−${profile.dsp.safetyMarginDb.toFixed(1)} dBFS)`
        : "OFF";

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* EQ Studio Header Bar & Integrated Profile Dock */}
      <div
        className="uz-panel"
        style={{
          padding: "10px 14px",
          gap: 10,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <Sliders size={16} color="var(--accent-bright)" />
            <div className="uz-seg" role="tablist" aria-label="Equalizer Mode">
              <button
                type="button"
                role="tab"
                aria-selected={mode === "basic"}
                className={mode === "basic" ? "active" : ""}
                onClick={() => setMode("basic")}
              >
                Basic Studio
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={mode === "advanced"}
                className={mode === "advanced" ? "active" : ""}
                onClick={() => setMode("advanced")}
              >
                Advanced ({currentBankLayout}-Band / Parametric)
              </button>
            </div>
            <div className="uz-seg" role="group" aria-label="A/B Comparison">
              <button
                type="button"
                className={abSlot === "A" ? "active" : ""}
                onClick={() => switchAbSlot("A")}
              >
                Slot A
              </button>
              <button
                type="button"
                className={abSlot === "B" ? "active" : ""}
                onClick={() => switchAbSlot("B")}
              >
                Slot B
              </button>
            </div>
            <button type="button" className="uz-btn sm" onClick={copyAToB} title="Copy Slot A into Slot B">
              <Copy size={12} /> A→B
            </button>
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                color: "var(--text-secondary)",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={levelMatchedCompare}
                onChange={(e) => setLevelMatchedCompare(e.target.checked)}
              />
              Level-Match
            </label>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="uz-btn sm"
              disabled={!canUndo}
              onClick={undo}
              aria-label="Undo EQ edit"
              title="Undo (Ctrl+Z)"
            >
              <Undo2 size={13} />
            </button>
            <button
              type="button"
              className="uz-btn sm"
              disabled={!canRedo}
              onClick={redo}
              aria-label="Redo EQ edit"
              title="Redo (Ctrl+Y)"
            >
              <Redo2 size={13} />
            </button>
            <button type="button" className="uz-btn sm" onClick={resetAllEq}>
              <RotateCcw size={13} /> Reset EQ
            </button>
            <button
              type="button"
              className={`uz-btn sm ${profile.dsp.enabled ? "primary" : ""}`}
              onClick={toggleDspBypass}
            >
              <Power size={13} /> {profile.dsp.enabled ? "EQ ACTIVE" : "BYPASSED"}
            </button>
          </div>
        </div>

        {/* Integrated Profile Workflow Dock (Select, Save, Duplicate, Import, Export, Delete) */}
        <div
          className="uz-well"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
            padding: "7px 10px",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap", flex: 1 }}>
            <label htmlFor="studio-profile-select" style={{ fontSize: 11.5, fontWeight: 700, color: "var(--text-secondary)" }}>
              PROFILE:
            </label>
            <select
              id="studio-profile-select"
              className="uz-select"
              style={{ height: 30, minWidth: 200 }}
              value={preferences.activePresetId || ""}
              onChange={(e) => e.target.value && selectPreset(e.target.value)}
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.category})
                </option>
              ))}
            </select>
            <span className="uz-badge">{inferBankLayout(profile)}-BAND</span>
            <span className="uz-badge">{profile.filters.length} FILTERS</span>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
            <button
              type="button"
              className="uz-btn sm primary"
              onClick={() => {
                setSaveProfileName(`${profile.name} Custom`);
                setSaveDialogOpen(true);
              }}
            >
              <Save size={12} /> Save As
            </button>
            <button type="button" className="uz-btn sm" onClick={() => void handleDuplicateActiveProfile()}>
              <Copy size={12} /> Duplicate
            </button>
            <label className="uz-btn sm" style={{ cursor: "pointer" }}>
              <FileUp size={12} /> Import
              <input
                type="file"
                accept=".json,.txt"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleStudioImport(f);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              type="button"
              className="uz-btn sm"
              onClick={() =>
                downloadText(
                  `${profile.name.replace(/\s+/g, "-")}.uzjam.json`,
                  JSON.stringify(profile, null, 2),
                )
              }
            >
              <Download size={12} /> Export
            </button>
            {activePresetEntry && !activePresetEntry.isBuiltin && (
              <button
                type="button"
                className="uz-btn sm danger"
                aria-label={`Delete profile ${activePresetEntry.name}`}
                onClick={() => {
                  void deletePresetEntry(activePresetEntry.id);
                  notify(`Deleted profile "${activePresetEntry.name}"`, "info");
                }}
              >
                <Trash2 size={12} />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Headroom & Clipping Protection Control Bar (Shared across BOTH Basic and Advanced!) */}
      <section className="uz-panel" style={{ gap: 10 }}>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            flexWrap: "wrap",
            gap: 10,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <span className="uz-panel-title">Headroom &amp; Clipping Policy</span>
            <div className="uz-seg" role="group" aria-label="Clipping protection policy">
              {(["auto", "smooth", "curve", "allowClipping"] as ClippingPolicy[]).map((pol) => (
                <button
                  key={pol}
                  type="button"
                  className={profile.dsp.clippingPolicy === pol ? "active" : ""}
                  onClick={() => handlePolicySelect(pol)}
                  title={POLICY_INFO[pol].summary}
                >
                  {POLICY_INFO[pol].label}
                </button>
              ))}
            </div>
            <button
              type="button"
              className="uz-btn sm"
              aria-label="Compare Curve vs Smooth policies"
              onClick={() => setShowPolicyHelp((v) => !v)}
            >
              <Info size={12} /> Curve vs Smooth
            </button>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            {/* Direct Manual Headroom & Safety Margin numeric controls right here in BOTH modes */}
            {(profile.dsp.clippingPolicy === "curve" || profile.dsp.clippingPolicy === "smooth") && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
                Manual Headroom (dB)
                <input
                  type="number"
                  className="uz-input mono"
                  style={{ width: 78, height: 28 }}
                  step={0.1}
                  min={0}
                  value={profile.dsp.manualHeadroomDb}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val >= 0) {
                      updateProfile((p) => {
                        p.dsp.manualHeadroomDb = val;
                        return p;
                      }, true);
                    }
                  }}
                />
              </label>
            )}
            {profile.dsp.clippingPolicy !== "allowClipping" && (
              <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12 }}>
                Safety Margin (dB)
                <input
                  type="number"
                  className="uz-input mono"
                  style={{ width: 72, height: 28 }}
                  step={0.1}
                  min={0}
                  value={profile.dsp.safetyMarginDb}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val) && val >= 0) {
                      updateProfile((p) => {
                        p.dsp.safetyMarginDb = val;
                        return p;
                      }, true);
                    }
                  }}
                />
              </label>
            )}
            <label
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 5,
                fontSize: 12,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={profile.dsp.limiterEnabled}
                onChange={(e) => handleLimiterToggle(e.target.checked)}
              />
              5 ms Look-Ahead Limiter
            </label>
          </div>
        </div>

        {/* Separate Unmistakable Readouts: Requested Preamp, Applied Headroom, Effective Gain, Limiter State */}
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(165px, 1fr))",
            gap: 8,
          }}
        >
          <div className="uz-well">
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>REQUESTED PREAMP</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
              {profile.dsp.preampDb >= 0 ? "+" : ""}
              {profile.dsp.preampDb.toFixed(2)} dB
            </div>
          </div>
          <div className="uz-well">
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>APPLIED HEADROOM</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
              −{(hr?.appliedHeadroomDb ?? 0).toFixed(2)} dB{" "}
              <span style={{ fontSize: 11, color: "var(--text-secondary)", fontWeight: 500 }}>
                (req −{(hr?.requiredHeadroomDb ?? 0).toFixed(1)})
              </span>
            </div>
          </div>
          <div className="uz-well">
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>EFFECTIVE GAIN</div>
            <div className="mono" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
              {(hr?.effectivePreampDb ?? 0) >= 0 ? "+" : ""}
              {(hr?.effectivePreampDb ?? 0).toFixed(2)} dB
              {profile.dsp.clippingPolicy === "smooth" && (
                <span style={{ fontSize: 11, color: "var(--accent-bright)", marginLeft: 6 }}>
                  ×{(hr?.smoothingFactor ?? 1).toFixed(2)}
                </span>
              )}
            </div>
          </div>
          <div className="uz-well">
            <div style={{ fontSize: 10.5, color: "var(--text-muted)" }}>LIMITER &amp; MARGIN</div>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, marginTop: 2 }}>
              <span className="mono" style={{ fontSize: 12.5, fontWeight: 700 }}>
                {limiterStatusLabel}
              </span>
              <span className={`uz-badge ${(hr?.predictedOverDb ?? 0) > 0.05 ? "danger" : "safe"}`}>
                <ShieldCheck size={11} />
                {(hr?.predictedOverDb ?? 0) > 0.05
                  ? `OVER +${hr?.predictedOverDb.toFixed(1)}`
                  : `+${(hr?.remainingMarginDb ?? 0).toFixed(1)} dB`}
              </span>
            </div>
          </div>
        </div>

        {showPolicyHelp && (
          <div className="uz-well" style={{ fontSize: 12, lineHeight: 1.5, color: "var(--text-secondary)" }}>
            <strong>How the four clipping policies differ:</strong>
            <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
              <li>
                <strong>Auto:</strong> Scans DC→Nyquist at your actual route sample rate ({(activeSampleRateHz / 1000).toFixed(1)} kHz) and applies the full required headroom attenuation automatically.
              </li>
              <li>
                <strong>Smooth:</strong> Keeps attenuation at your Manual Headroom budget and proportionally scales down positive filter boosts (leaving cuts untouched) so effective peaks stay within budget. Both the solid effective response curve and real audio use this exact factor.
              </li>
              <li>
                <strong>Curve:</strong> Preserves your exact unscaled EQ transfer shape and applies your explicit Manual Headroom budget directly — ideal when you want exact curve geometry without peak scaling.
              </li>
              <li>
                <strong>Allow clipping:</strong> Removes both automatic headroom reduction and the 5 ms limiter for raw unprotected signal flow.
              </li>
            </ul>
          </div>
        )}
      </section>

      {mode === "basic" ? (
        <>
          {/* Visible Underlying Advanced Tuning Notice (Audit Finding #22) */}
          {underlyingAdvancedFilters.length > 0 && (
            <div
              className="uz-panel"
              style={{
                flexDirection: "row",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "9px 14px",
                borderColor: "var(--accent)",
                flexWrap: "wrap",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12.5 }}>
                <Info size={15} color="var(--accent-bright)" />
                <span>
                  <strong>Underlying Advanced tuning active:</strong> {underlyingAdvancedFilters.length}{" "}
                  parametric filter{underlyingAdvancedFilters.length > 1 ? "s are" : " is"} processing
                  alongside Basic tone controls (total curve peak +{(hr?.maximumEqGainDb ?? 0).toFixed(1)} dB).
                </span>
              </div>
              <div style={{ display: "flex", gap: 6 }}>
                <button type="button" className="uz-btn sm" onClick={() => setMode("advanced")}>
                  Inspect in Advanced
                </button>
                <button type="button" className="uz-btn sm danger" onClick={flattenAdvancedFilters}>
                  Flatten Advanced Filters
                </button>
              </div>
            </div>
          )}

          {/* Quick DSP Preset Bank (All 13 Built-In Presets) */}
          <section className="uz-panel">
            <div className="uz-panel-header">
              <span className="uz-panel-title">Studio &amp; Listening Presets (Real DSP Curves)</span>
              <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                13 calibrated presets · click to engage immediately
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {builtinPresets.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  className={`uz-btn sm ${preferences.activePresetId === preset.id ? "primary" : ""}`}
                  onClick={() => selectPreset(preset.id)}
                  title={preset.description}
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </section>

          {/* Six Canonical Basic Musical Tone Controls + Preamp + Balance + Headroom */}
          <section className="uz-panel">
            <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
              <span className="uz-panel-title">
                Musical Tone Shaping (6 Controls) · Balance · Preamp
              </span>
              <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                Shared engine mapping · Drag or scroll · Shift for 0.1 dB fine precision · Double-click to zero
              </span>
            </div>
            <div
              style={{
                display: "flex",
                justifyContent: "space-around",
                flexWrap: "wrap",
                gap: 14,
                padding: "6px 0",
              }}
            >
              {BASIC_TONE_CONTROLS.map((ctrl) => (
                <div
                  key={ctrl.key}
                  title={ctrl.detail}
                  style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}
                >
                  <RotaryKnob
                    label={ctrl.label}
                    value={geq[ctrl.key]}
                    min={-12}
                    max={12}
                    bipolar
                    unit="dB"
                    onChange={(v) => setToneControl(ctrl.key, v)}
                  />
                  <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>{ctrl.region}</span>
                </div>
              ))}
              <div style={{ width: 1, background: "var(--border-subtle)", alignSelf: "stretch" }} />
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                <RotaryKnob
                  label="PREAMP"
                  value={Math.max(-24, Math.min(12, profile.dsp.preampDb))}
                  min={-24}
                  max={12}
                  bipolar
                  unit="dB"
                  accentColor="var(--accent-warm)"
                  onChange={(v) =>
                    updateProfile((p) => {
                      p.dsp.preampDb = v;
                      return p;
                    }, true)
                  }
                />
                <input
                  type="number"
                  aria-label="Exact preamp dB"
                  className="uz-input mono"
                  style={{ width: 68, height: 24, padding: "2px 6px", fontSize: 11, textAlign: "center" }}
                  step={0.1}
                  value={profile.dsp.preampDb}
                  onChange={(e) => {
                    const val = Number(e.target.value);
                    if (Number.isFinite(val)) {
                      updateProfile((p) => {
                        p.dsp.preampDb = val;
                        return p;
                      }, true);
                    }
                  }}
                />
              </div>
              <RotaryKnob
                label="BALANCE"
                value={routing.balance * 100}
                min={-100}
                max={100}
                step={1}
                precision={0}
                bipolar
                unit="%"
                onChange={(v) =>
                  updateProfile((p) => {
                    p.dsp.chain.channelRouting.enabled = true;
                    p.dsp.chain.channelRouting.balance = v / 100;
                    return p;
                  }, true)
                }
              />
            </div>
          </section>

          {/* Synchronized 10-Band ISO Graphic Faders & Live Response Curve */}
          <section className="uz-panel">
            <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
              <span className="uz-panel-title">10-Band ISO Graphic EQ &amp; Synchronized Curve</span>
              <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
                <div className="uz-seg" role="group" aria-label="Basic EQ presentation">
                  <button
                    type="button"
                    className={basicView === "faders" ? "active" : ""}
                    onClick={() => setBasicView("faders")}
                  >
                    10-Band Faders
                  </button>
                  <button
                    type="button"
                    className={basicView === "curve" ? "active" : ""}
                    onClick={() => setBasicView("curve")}
                  >
                    Live Curve Graph
                  </button>
                </div>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
                  <input
                    type="checkbox"
                    checked={geq.enabled}
                    onChange={(e) =>
                      updateProfile((p) => {
                        p.dsp.chain.graphicEq.enabled = e.target.checked;
                        return p;
                      }, true)
                    }
                  />
                  Graphic &amp; Tone EQ On
                </label>
              </div>
            </div>

            {basicView === "faders" ? (
              <div className="uz-fader-bank">
                {GRAPHIC_EQ_FREQUENCIES.map((freq, idx) => (
                  <StudioFader
                    key={freq}
                    label={BAND_LABELS[idx]!}
                    value={geq.bandsDb[idx] ?? 0}
                    min={-15}
                    max={15}
                    step={0.5}
                    onChange={(db) => setGraphicBand(idx, db)}
                  />
                ))}
              </div>
            ) : (
              <ParametricGraph
                filters={profile.filters}
                selectedFilterId={selectedFilter?.id ?? null}
                auditionFilterId={auditionFilterId}
                analysis={analysis}
                visualizer={visualizer}
                stockFrCurve={activeHp?.measurement?.points ?? null}
                stockFrLabel={activeHp?.measurement ? `${activeHp.brand} ${activeHp.model} (Measured)` : null}
                targetCurve={activeTarget?.points ?? null}
                targetLabel={activeTarget?.name ?? null}
                showSpectrum={showSpectrum}
                showStockFr={showStockFr}
                showTarget={showTarget}
                showPredicted={showPredicted}
                showIndividual={false}
                channelView={channelView}
                gainRangeDb={gainRangeDb}
                freqZoom={freqZoom}
                smoothing={smoothing}
                graphColor={preferences.graphColor || undefined}
                onSelectFilter={setSelectedFilterId}
                onUpdateFilter={updateFilterById}
                onAddFilterAt={addFilterAt}
                onDeleteFilter={deleteFilterById}
                onToggleAudition={(id) => setAuditionFilterId(auditionFilterId === id ? null : id)}
                onResetZoom={() => {
                  setFreqZoom([20, 20000]);
                  setGainRangeDb(18);
                }}
              />
            )}
          </section>
        </>
      ) : (
        <>
          {/* Explicit 10-Band, 15-Band, 30-Band Layout Selector & View Mode */}
          <section className="uz-panel">
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                flexWrap: "wrap",
                gap: 8,
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <span className="uz-panel-title">Bank Layout:</span>
                <div className="uz-seg" role="group" aria-label="Advanced EQ band bank layout">
                  {([10, 15, 30] as AdvancedBankLayout[]).map((count) => (
                    <button
                      key={count}
                      type="button"
                      className={currentBankLayout === count ? "active" : ""}
                      onClick={() => requestBankLayout(count)}
                    >
                      {count}-Band
                    </button>
                  ))}
                </div>
                {previousBankRecovery && (
                  <button type="button" className="uz-btn sm active" onClick={restorePreviousBank}>
                    <RotateCcw size={12} /> Restore Previous Tuning
                  </button>
                )}
              </div>

              <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
                <div className="uz-seg" role="group" aria-label="Advanced editor view">
                  <button
                    type="button"
                    className={advancedView === "both" ? "active" : ""}
                    onClick={() => setAdvancedView("both")}
                  >
                    Curve + Faders
                  </button>
                  <button
                    type="button"
                    className={advancedView === "curve" ? "active" : ""}
                    onClick={() => setAdvancedView("curve")}
                  >
                    Curve Only
                  </button>
                  <button
                    type="button"
                    className={advancedView === "faders" ? "active" : ""}
                    onClick={() => setAdvancedView("faders")}
                  >
                    Fader Rack
                  </button>
                </div>
                <button
                  type="button"
                  className="uz-btn sm primary"
                  onClick={() => addFilterAt(1000, 0, "peak")}
                >
                  <Plus size={12} /> Add Filter ({profile.filters.length}/{MAX_PARAMETRIC_FILTERS})
                </button>
              </div>
            </div>

            {/* Interactive Logarithmic Parametric Curve */}
            {advancedView !== "faders" && (
              <>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <div className="uz-seg">
                      {(["stereo", "left", "right"] as const).map((c) => (
                        <button
                          key={c}
                          type="button"
                          className={channelView === c ? "active" : ""}
                          onClick={() => setChannelView(c)}
                        >
                          {c === "stereo" ? "L+R" : c === "left" ? "L" : "R"}
                        </button>
                      ))}
                    </div>
                    <div className="uz-seg" title="Gain axis zoom">
                      {([6, 12, 18, 30] as const).map((r) => (
                        <button
                          key={r}
                          type="button"
                          className={gainRangeDb === r ? "active" : ""}
                          onClick={() => setGainRangeDb(r)}
                        >
                          ±{r} dB
                        </button>
                      ))}
                    </div>
                    <select
                      className="uz-select"
                      style={{ height: 28, fontSize: 11.5 }}
                      aria-label="Frequency axis zoom"
                      value={`${freqZoom[0]}-${freqZoom[1]}`}
                      onChange={(e) => {
                        const [a, b] = e.target.value.split("-").map(Number);
                        setFreqZoom([a!, b!]);
                      }}
                    >
                      <option value="20-20000">20 Hz – 20 kHz (Full)</option>
                      <option value="20-500">20 Hz – 500 Hz (Bass)</option>
                      <option value="200-6000">200 Hz – 6 kHz (Midrange)</option>
                      <option value="2000-20000">2 kHz – 20 kHz (Treble)</option>
                    </select>
                    <select
                      className="uz-select"
                      style={{ height: 28, fontSize: 11.5 }}
                      aria-label="Graph smoothing"
                      value={smoothing}
                      onChange={(e) => setSmoothing(e.target.value as SmoothingMode)}
                    >
                      <option value="none">Smoothing: None</option>
                      <option value="oct24">1/24 Octave</option>
                      <option value="oct12">1/12 Octave</option>
                      <option value="oct6">1/6 Octave</option>
                      <option value="oct3">1/3 Octave</option>
                    </select>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                    <button type="button" className={`uz-btn sm ${showSpectrum ? "active" : ""}`} onClick={() => setShowSpectrum((v) => !v)}>
                      Live Spectrum
                    </button>
                    <button type="button" className={`uz-btn sm ${showIndividual ? "active" : ""}`} onClick={() => setShowIndividual((v) => !v)}>
                      Filter Fill
                    </button>
                    <button type="button" className={`uz-btn sm ${showStockFr ? "active" : ""}`} onClick={() => setShowStockFr((v) => !v)}>
                      Stock FR
                    </button>
                    <button type="button" className={`uz-btn sm ${showTarget ? "active" : ""}`} onClick={() => setShowTarget((v) => !v)}>
                      Target
                    </button>
                    <button type="button" className={`uz-btn sm ${showPredicted ? "active" : ""}`} onClick={() => setShowPredicted((v) => !v)}>
                      Corrected Est.
                    </button>
                    <button type="button" className="uz-btn sm" onClick={() => { setFreqZoom([20, 20000]); setGainRangeDb(18); }}>
                      <ZoomIn size={12} /> Reset Zoom
                    </button>
                  </div>
                </div>

                <ParametricGraph
                  filters={profile.filters}
                  selectedFilterId={selectedFilter?.id ?? null}
                  auditionFilterId={auditionFilterId}
                  analysis={analysis}
                  visualizer={visualizer}
                  stockFrCurve={activeHp?.measurement?.points ?? null}
                  stockFrLabel={activeHp?.measurement ? `${activeHp.brand} ${activeHp.model} (Measured)` : null}
                  targetCurve={activeTarget?.points ?? null}
                  targetLabel={activeTarget?.name ?? null}
                  showSpectrum={showSpectrum}
                  showStockFr={showStockFr}
                  showTarget={showTarget}
                  showPredicted={showPredicted}
                  showIndividual={showIndividual}
                  channelView={channelView}
                  gainRangeDb={gainRangeDb}
                  freqZoom={freqZoom}
                  smoothing={smoothing}
                  graphColor={preferences.graphColor || undefined}
                  onSelectFilter={setSelectedFilterId}
                  onUpdateFilter={updateFilterById}
                  onAddFilterAt={addFilterAt}
                  onDeleteFilter={deleteFilterById}
                  onToggleAudition={(id) => setAuditionFilterId(auditionFilterId === id ? null : id)}
                  onResetZoom={() => {
                    setFreqZoom([20, 20000]);
                    setGainRangeDb(18);
                  }}
                />
              </>
            )}

            {/* Traditional Fixed-Band Fader Rack (10 / 15 / 30 Bands Synchronized Live!) */}
            {advancedView !== "curve" && profile.filters.length > 0 && (
              <div style={{ overflowX: "auto", paddingBottom: 4 }}>
                <div
                  style={{
                    display: "grid",
                    gridTemplateColumns: `repeat(${profile.filters.length}, minmax(48px, 1fr))`,
                    gap: 6,
                    minWidth: profile.filters.length > 12 ? profile.filters.length * 54 : undefined,
                  }}
                >
                  {profile.filters.map((f) => (
                    <div
                      key={f.id}
                      onClick={() => setSelectedFilterId(f.id)}
                      style={{
                        borderRadius: 6,
                        outline:
                          selectedFilter?.id === f.id ? "2px solid var(--accent)" : undefined,
                      }}
                    >
                      <StudioFader
                        label={fmtFreqShort(f.frequencyHz)}
                        value={Math.max(-18, Math.min(18, f.gainDb))}
                        min={-18}
                        max={18}
                        step={0.5}
                        onChange={(db) => updateFilterById(f.id, { gainDb: db }, true)}
                      />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Selected Filter Precision Inspector (With Unclamped Numeric Inputs!) + Filter Bank List */}
          <div className="uz-grid-2">
            <section className="uz-panel">
              <div className="uz-panel-header">
                <span className="uz-panel-title">
                  {selectedFilter
                    ? `Selected Filter #${profile.filters.findIndex((f) => f.id === selectedFilter.id) + 1}`
                    : "Filter Inspector"}
                </span>
                {selectedFilter && (
                  <div style={{ display: "flex", gap: 6 }}>
                    <button
                      type="button"
                      className={`uz-btn sm ${selectedFilter.enabled ? "active" : ""}`}
                      onClick={() => updateFilterById(selectedFilter.id, { enabled: !selectedFilter.enabled })}
                    >
                      {selectedFilter.enabled ? "Active" : "Bypassed"}
                    </button>
                    <button
                      type="button"
                      className={`uz-btn sm ${auditionFilterId === selectedFilter.id ? "active" : ""}`}
                      onClick={() =>
                        setAuditionFilterId(auditionFilterId === selectedFilter.id ? null : selectedFilter.id)
                      }
                    >
                      Solo
                    </button>
                    <button
                      type="button"
                      className="uz-btn sm danger"
                      aria-label="Delete selected filter"
                      onClick={() => deleteFilterById(selectedFilter.id)}
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                )}
              </div>

              {selectedFilter ? (
                <>
                  <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                    <select
                      className="uz-select"
                      aria-label="Filter type"
                      value={selectedFilter.kind}
                      onChange={(e) =>
                        updateFilterById(selectedFilter.id, { kind: e.target.value as FilterKind })
                      }
                    >
                      <option value="peak">Bell / Peak</option>
                      <option value="lowShelf">Low Shelf</option>
                      <option value="highShelf">High Shelf</option>
                      <option value="lowPass">Low Pass</option>
                      <option value="highPass">High Pass</option>
                      <option value="notch">Notch</option>
                      <option value="bandPass">Band Pass</option>
                      <option value="allPass">All Pass</option>
                    </select>
                    <select
                      className="uz-select"
                      aria-label="Filter channel"
                      value={selectedFilter.channel}
                      onChange={(e) =>
                        updateFilterById(selectedFilter.id, { channel: e.target.value as ChannelMode })
                      }
                    >
                      <option value="stereo">Stereo (L + R)</option>
                      <option value="left">Left Channel Only</option>
                      <option value="right">Right Channel Only</option>
                    </select>
                    {(selectedFilter.kind === "lowPass" || selectedFilter.kind === "highPass") && (
                      <select
                        className="uz-select"
                        aria-label="Filter slope"
                        value={selectedFilter.slopeDbPerOct || 12}
                        onChange={(e) =>
                          updateFilterById(selectedFilter.id, { slopeDbPerOct: Number(e.target.value) })
                        }
                      >
                        <option value={12}>12 dB/oct</option>
                        <option value={24}>24 dB/oct</option>
                        <option value={36}>36 dB/oct</option>
                        <option value={48}>48 dB/oct</option>
                      </select>
                    )}
                  </div>

                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {FILTER_DESCRIPTIONS[selectedFilter.kind]}
                  </div>

                  {/* Knobs + Unclamped Precise Numeric Inputs (Never silently clamps valid imported/entered values) */}
                  <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, paddingTop: 4 }}>
                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <RotaryKnob
                        label="FREQ"
                        value={Math.max(20, Math.min(20000, selectedFilter.frequencyHz))}
                        min={20}
                        max={20000}
                        step={1}
                        defaultValue={1000}
                        precision={0}
                        unit="Hz"
                        onChange={(v) => updateFilterById(selectedFilter.id, { frequencyHz: v })}
                      />
                      <input
                        type="number"
                        aria-label="Exact filter frequency Hz"
                        className="uz-input mono"
                        style={{ width: "100%", height: 26, fontSize: 11, textAlign: "center" }}
                        step={1}
                        min={0.1}
                        value={selectedFilter.frequencyHz}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0) {
                            updateFilterById(selectedFilter.id, { frequencyHz: v }, true);
                          }
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <RotaryKnob
                        label="GAIN"
                        value={Math.max(-24, Math.min(24, selectedFilter.gainDb))}
                        min={-24}
                        max={24}
                        step={0.1}
                        bipolar
                        unit="dB"
                        onChange={(v) => updateFilterById(selectedFilter.id, { gainDb: v })}
                      />
                      <input
                        type="number"
                        aria-label="Exact filter gain dB (unclamped)"
                        className="uz-input mono"
                        style={{ width: "100%", height: 26, fontSize: 11, textAlign: "center" }}
                        step={0.1}
                        value={selectedFilter.gainDb}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) {
                            updateFilterById(selectedFilter.id, { gainDb: v }, true);
                          }
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <RotaryKnob
                        label="Q FACTOR"
                        value={Math.max(0.1, Math.min(20, selectedFilter.q))}
                        min={0.1}
                        max={20}
                        step={0.05}
                        defaultValue={1.41}
                        precision={2}
                        onChange={(v) => updateFilterById(selectedFilter.id, { q: v })}
                      />
                      <input
                        type="number"
                        aria-label="Exact filter Q factor"
                        className="uz-input mono"
                        style={{ width: "100%", height: 26, fontSize: 11, textAlign: "center" }}
                        step={0.05}
                        min={0.01}
                        value={selectedFilter.q}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v > 0) {
                            updateFilterById(selectedFilter.id, { q: v }, true);
                          }
                        }}
                      />
                    </div>

                    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4 }}>
                      <RotaryKnob
                        label="PREAMP"
                        value={Math.max(-24, Math.min(12, profile.dsp.preampDb))}
                        min={-24}
                        max={12}
                        bipolar
                        unit="dB"
                        accentColor="var(--accent-warm)"
                        onChange={(v) =>
                          updateProfile((p) => {
                            p.dsp.preampDb = v;
                            return p;
                          }, true)
                        }
                      />
                      <input
                        type="number"
                        aria-label="Exact preamp dB (unclamped)"
                        className="uz-input mono"
                        style={{ width: "100%", height: 26, fontSize: 11, textAlign: "center" }}
                        step={0.1}
                        value={profile.dsp.preampDb}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v)) {
                            updateProfile((p) => {
                              p.dsp.preampDb = v;
                              return p;
                            }, true);
                          }
                        }}
                      />
                    </div>
                  </div>
                </>
              ) : (
                <div style={{ padding: 18, color: "var(--text-secondary)", textAlign: "center" }}>
                  Choose a <strong>10-Band, 15-Band, or 30-Band</strong> layout above, double-click on the graph, or click <strong>Add Filter</strong>.
                </div>
              )}
            </section>

            {/* Parametric Filter Bank List */}
            <section className="uz-panel">
              <div className="uz-panel-header">
                <span className="uz-panel-title">
                  Active Filters ({profile.filters.length}) · {currentBankLayout}-Band Layout
                </span>
                <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>Click row to inspect</span>
              </div>
              <div style={{ maxHeight: 245, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
                {profile.filters.map((f, i) => (
                  <div
                    key={f.id}
                    onClick={() => setSelectedFilterId(f.id)}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "30px 76px 80px 76px 60px 54px 28px",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 8px",
                      borderRadius: 5,
                      cursor: "pointer",
                      background: selectedFilter?.id === f.id ? "var(--accent-dim)" : "var(--bg-well)",
                      border: `1px solid ${selectedFilter?.id === f.id ? "var(--accent)" : "var(--border-subtle)"}`,
                      opacity: f.enabled ? 1 : 0.48,
                      fontSize: 11.5,
                    }}
                  >
                    <span className="mono" style={{ color: "var(--text-muted)" }}>
                      #{i + 1}
                    </span>
                    <span style={{ fontWeight: 600 }}>{f.kind}</span>
                    <span className="mono">
                      {f.frequencyHz >= 1000
                        ? `${(f.frequencyHz / 1000).toFixed(2)}k`
                        : `${Math.round(f.frequencyHz)} Hz`}
                    </span>
                    <span
                      className="mono"
                      style={{
                        color:
                          f.gainDb > 0
                            ? "var(--accent-bright)"
                            : f.gainDb < 0
                              ? "var(--accent-warm)"
                              : "var(--text-secondary)",
                      }}
                    >
                      {f.gainDb >= 0 ? "+" : ""}
                      {f.gainDb.toFixed(1)} dB
                    </span>
                    <span className="mono">Q {f.q.toFixed(2)}</span>
                    <span style={{ fontSize: 10.5, textTransform: "uppercase", color: "var(--text-secondary)" }}>
                      {f.channel === "stereo" ? "L+R" : f.channel}
                    </span>
                    <button
                      type="button"
                      className="uz-btn sm"
                      style={{ height: 22, padding: 0 }}
                      aria-label={`Delete filter ${i + 1}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteFilterById(f.id);
                      }}
                    >
                      <Trash2 size={11} />
                    </button>
                  </div>
                ))}
                {!profile.filters.length && (
                  <div style={{ padding: 20, textAlign: "center", color: "var(--text-secondary)", fontSize: 12 }}>
                    Flat filter bank (0 filters). Select 10-Band, 15-Band, or 30-Band above or double-click the graph.
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}

      {/* Save Profile Dialog (Accessible + Explicit type="button" Cancel/Close — Audit #26 & #28) */}
      {saveDialogOpen && (
        <div
          className="uz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="save-profile-dialog-title"
        >
          <form className="uz-modal" onSubmit={(e) => void handleQuickSaveProfile(e)}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong id="save-profile-dialog-title" style={{ fontSize: 16 }}>
                Save EQ Studio Profile
              </strong>
              <button
                type="button"
                className="uz-btn sm"
                aria-label="Close save profile dialog"
                onClick={() => setSaveDialogOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
              Profile Name
              <input
                className="uz-input"
                autoFocus
                required
                value={saveProfileName}
                onChange={(e) => setSaveProfileName(e.target.value)}
                placeholder="e.g. Edition XS — Warm Reference"
              />
            </label>
            <label style={{ display: "flex", flexDirection: "column", gap: 4, fontSize: 12.5 }}>
              Category
              <select
                className="uz-select"
                value={saveCategory}
                onChange={(e) => setSaveCategory(e.target.value)}
              >
                <option value="Custom">Custom</option>
                <option value="Headphone">Headphone</option>
                <option value="Studio">Studio</option>
                <option value="Bass">Bass</option>
                <option value="Gaming">Gaming</option>
                <option value="Vocal">Vocal</option>
              </select>
            </label>
            <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
              Saves all {profile.filters.length} parametric filters, {currentBankLayout}-band layout, 10-band graphic sliders, 6 Basic tone controls, DSP rack settings, and clipping policy.
            </div>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="uz-btn"
                onClick={() => setSaveDialogOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="uz-btn primary">
                <Save size={13} /> Save Profile
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Allow Clipping Disclaimer Dialog */}
      {clippingConfirmOpen && (
        <div
          className="uz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="allow-clipping-title"
        >
          <div className="uz-modal">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <AlertTriangle size={18} color="var(--warn)" />
                <strong id="allow-clipping-title" style={{ fontSize: 16 }}>
                  Allow Unprotected Clipping?
                </strong>
              </div>
              <button
                type="button"
                className="uz-btn sm"
                aria-label="Close clipping warning"
                onClick={() => setClippingConfirmOpen(false)}
              >
                <X size={14} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.55, color: "var(--text-secondary)" }}>
              Selecting <strong>Allow clipping</strong> removes automatic headroom attenuation{" "}
              <strong>and disables the 5 ms look-ahead limiter</strong>. Positive EQ boosts or preamp
              gain can push output samples past 0 dBFS, causing hard digital distortion or unexpectedly
              loud playback on headphones and speakers. Lower your hardware volume before testing.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="uz-btn"
                onClick={() => setClippingConfirmOpen(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="uz-btn danger"
                onClick={confirmAllowClipping}
              >
                Allow Clipping (Disable Protection)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Destructive Bank Layout Conversion Dialog */}
      {pendingBankSwitch !== null && (
        <div
          className="uz-modal-backdrop"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bank-switch-title"
        >
          <div className="uz-modal">
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <strong id="bank-switch-title" style={{ fontSize: 16 }}>
                Switch to {pendingBankSwitch}-Band Layout?
              </strong>
              <button
                type="button"
                className="uz-btn sm"
                aria-label="Cancel bank layout change"
                onClick={() => setPendingBankSwitch(null)}
              >
                <X size={14} />
              </button>
            </div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: "var(--text-secondary)" }}>
              Your current profile has{" "}
              <strong>{underlyingAdvancedFilters.length} active tuned filter{underlyingAdvancedFilters.length > 1 ? "s" : ""}</strong>.
              Switching to the clean {pendingBankSwitch}-band ISO bank replaces the current filter list
              with {pendingBankSwitch} flat bands. Your previous tuning will be kept in Undo history and
              a one-click <strong>Restore Previous Tuning</strong> button will remain available.
            </p>
            <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
              <button
                type="button"
                className="uz-btn"
                onClick={() => setPendingBankSwitch(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="uz-btn primary"
                onClick={() => applyBankLayout(pendingBankSwitch)}
              >
                Switch to {pendingBankSwitch}-Band Bank
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
