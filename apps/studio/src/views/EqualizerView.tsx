import React, { useMemo, useState } from "react";
import {
  Copy,
  Plus,
  Power,
  Redo2,
  RotateCcw,
  ShieldCheck,
  Sliders,
  Trash2,
  Undo2,
  ZoomIn,
} from "lucide-react";
import { ParametricGraph } from "../components/ParametricGraph";
import { RotaryKnob } from "../components/RotaryKnob";
import { StudioFader } from "../components/StudioFader";
import { useUzjam } from "../state/useUzjamStore";
import {
  GRAPHIC_EQ_FREQUENCIES,
  type ChannelMode,
  type ClippingPolicy,
  type EqFilter,
  type FilterKind,
  type HeadroomMode,
  type SmoothingMode,
} from "../types/uzjam";

const BAND_LABELS = ["31.5", "63", "125", "250", "500", "1k", "2k", "4k", "8k", "16k"];

export const EqualizerView: React.FC = () => {
  const {
    profile,
    updateProfile,
    analysis,
    presets,
    selectPreset,
    headphones,
    targets,
    preferences,
    visualizer,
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

  const selectedFilter =
    profile.filters.find((f) => f.id === selectedFilterId) || profile.filters[0] || null;

  const geq = profile.dsp.chain.graphicEq;
  const routing = profile.dsp.chain.channelRouting;
  const hr = analysis?.analysis.headroom;

  const setGraphicBand = (index: number, db: number) => {
    updateProfile((prev) => {
      prev.dsp.chain.graphicEq.enabled = true;
      prev.dsp.chain.graphicEq.bandsDb[index] = db;
      return prev;
    }, true);
  };

  const setMacro = (
    key: "subBassDb" | "bassDb" | "midrangeDb" | "trebleDb" | "vocalClarityDb",
    db: number,
  ) => {
    updateProfile((prev) => {
      prev.dsp.chain.graphicEq.enabled = true;
      prev.dsp.chain.graphicEq[key] = db;
      return prev;
    }, true);
  };

  const resetAllEq = () => {
    updateProfile((prev) => {
      prev.dsp.preampDb = 0;
      prev.dsp.chain.graphicEq = {
        enabled: false,
        bandsDb: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
        subBassDb: 0,
        bassDb: 0,
        midrangeDb: 0,
        trebleDb: 0,
        vocalClarityDb: 0,
      };
      prev.dsp.chain.channelRouting.balance = 0;
      prev.filters = prev.filters.map((f) => ({ ...f, gainDb: 0 }));
      return prev;
    }, true);
    notify("Reset all EQ bands, macros, balance, and preamp to 0.0 dB", "info");
  };

  const addFilterAt = (freqHz: number, gainDb: number, kind: FilterKind = "peak") => {
    if (profile.filters.length >= 32) {
      notify("Maximum 32 parametric filters per profile reached", "warn");
      return;
    }
    const id = `peq-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const nextFilter: EqFilter = {
      id,
      enabled: true,
      kind,
      frequencyHz: Math.min(20000, Math.max(20, Math.round(freqHz))),
      gainDb: Math.min(30, Math.max(-30, gainDb)),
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

  const load20BandTemplate = () => {
    const freqs = [
      25, 35, 50, 70, 100, 140, 200, 280, 400, 560, 800, 1100, 1600, 2200, 3200, 4500, 6400, 9000,
      12800, 16000,
    ];
    updateProfile((prev) => {
      prev.filters = freqs.map((f, i) => ({
        id: `peq20-${i + 1}`,
        enabled: true,
        kind: i === 0 ? "lowShelf" : i === freqs.length - 1 ? "highShelf" : "peak",
        frequencyHz: f,
        gainDb: 0,
        q: i === 0 || i === freqs.length - 1 ? 0.71 : 2.2,
        channel: "stereo",
        slopeDbPerOct: null,
      }));
      return prev;
    }, true);
    setSelectedFilterId("peq20-1");
    notify("Initialized 20-band fully parametric filter bank", "safe");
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

  const builtinPresets = presets.filter((p) => p.isBuiltin);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* EQ Studio Header Bar */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <Sliders size={16} color="var(--accent-bright)" />
          <div className="uz-seg" role="tablist" aria-label="Equalizer Mode">
            <button className={mode === "basic" ? "active" : ""} onClick={() => setMode("basic")}>
              Basic 10-Band EQ
            </button>
            <button className={mode === "advanced" ? "active" : ""} onClick={() => setMode("advanced")}>
              Advanced Parametric (20+ Bands)
            </button>
          </div>
          <div className="uz-seg" role="group" aria-label="A/B Comparison">
            <button className={abSlot === "A" ? "active" : ""} onClick={() => switchAbSlot("A")}>
              Slot A
            </button>
            <button className={abSlot === "B" ? "active" : ""} onClick={() => switchAbSlot("B")}>
              Slot B
            </button>
          </div>
          <button className="uz-btn sm" onClick={copyAToB} title="Copy Slot A into Slot B">
            <Copy size={12} /> A→B
          </button>
          <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, color: "var(--text-secondary)", cursor: "pointer" }}>
            <input
              type="checkbox"
              checked={levelMatchedCompare}
              onChange={(e) => setLevelMatchedCompare(e.target.checked)}
            />
            Level-Match
          </label>
        </div>

        <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <button className="uz-btn sm" disabled={!canUndo} onClick={undo} title="Undo (Ctrl+Z)">
            <Undo2 size={13} />
          </button>
          <button className="uz-btn sm" disabled={!canRedo} onClick={redo} title="Redo (Ctrl+Y)">
            <Redo2 size={13} />
          </button>
          <button className="uz-btn sm" onClick={resetAllEq}>
            <RotateCcw size={13} /> Reset EQ
          </button>
          <button
            className={`uz-btn sm ${profile.dsp.enabled ? "primary" : ""}`}
            onClick={toggleDspBypass}
          >
            <Power size={13} /> {profile.dsp.enabled ? "EQ ACTIVE" : "BYPASSED"}
          </button>
        </div>
      </div>

      {/* Headroom & Safety Telemetry Strip */}
      <div className="uz-grid-3" style={{ gap: 8 }}>
        <div className="uz-panel" style={{ padding: "8px 12px", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 10, color: "var(--text-muted)" }}>CURVE PEAK / PREAMP</div>
            <div className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
              +{(hr?.maximumEqGainDb ?? 0).toFixed(1)} dB · User {profile.dsp.preampDb >= 0 ? "+" : ""}
              {profile.dsp.preampDb.toFixed(1)} dB
            </div>
          </div>
          <span className="uz-badge accent">{profile.dsp.headroomMode.toUpperCase()}</span>
        </div>
        <div className="uz-panel" style={{ padding: "8px 12px", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <div style={{ fontSize: 10, color: "var(--text-muted)" }}>APPLIED HEADROOM / EFF. PREAMP</div>
            <div className="mono" style={{ fontSize: 13.5, fontWeight: 700 }}>
              −{(hr?.appliedHeadroomDb ?? 0).toFixed(1)} dB → {(hr?.effectivePreampDb ?? 0).toFixed(1)} dB
            </div>
          </div>
          <span className={`uz-badge ${(hr?.predictedOverDb ?? 0) > 0.05 ? "danger" : "safe"}`}>
            <ShieldCheck size={12} />
            {(hr?.predictedOverDb ?? 0) > 0.05
              ? `OVER +${hr?.predictedOverDb.toFixed(1)} dB`
              : `MARGIN ${(hr?.remainingMarginDb ?? 0).toFixed(1)} dB`}
          </span>
        </div>
        <div className="uz-panel" style={{ padding: "8px 12px", flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <select
              className="uz-select"
              style={{ height: 26, fontSize: 11 }}
              aria-label="Clipping protection policy"
              value={profile.dsp.clippingPolicy}
              onChange={(e) => {
                const policy = e.target.value as ClippingPolicy;
                const hMode: HeadroomMode =
                  policy === "allowClipping"
                    ? "off"
                    : policy === "auto"
                      ? "auto"
                      : "manual";
                updateProfile((p) => {
                  p.dsp.clippingPolicy = policy;
                  p.dsp.headroomMode = hMode;
                  return p;
                }, true);
              }}
            >
              <option value="auto">Auto Headroom</option>
              <option value="curve">Manual Headroom</option>
              <option value="smooth">Smooth Peaks</option>
              <option value="allowClipping">Allow Clipping (Off)</option>
            </select>
            <label style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: 11, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={profile.dsp.limiterEnabled}
                onChange={(e) =>
                  updateProfile((p) => {
                    p.dsp.limiterEnabled = e.target.checked;
                    return p;
                  }, true)
                }
              />
              5ms Limiter
            </label>
          </div>
        </div>
      </div>

      {mode === "basic" ? (
        <>
          {/* Quick DSP Preset Bank (All 13 Built-In Presets) */}
          <section className="uz-panel">
            <div className="uz-panel-header">
              <span className="uz-panel-title">Studio &amp; Listening Presets (Real DSP Curves)</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                13 calibrated presets · click to engage immediately
              </span>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              {builtinPresets.map((preset) => (
                <button
                  key={preset.id}
                  className={`uz-btn sm ${preferences.activePresetId === preset.id ? "primary" : ""}`}
                  onClick={() => selectPreset(preset.id)}
                  title={preset.description}
                >
                  {preset.name}
                </button>
              ))}
            </div>
          </section>

          {/* 10-Band ISO Graphic Equalizer */}
          <section className="uz-panel">
            <div className="uz-panel-header">
              <span className="uz-panel-title">10-Band ISO Graphic Equalizer</span>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Drag or scroll faders · Double-click any band to reset 0 dB
                </span>
                <label style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11.5, cursor: "pointer" }}>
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
                  Graphic EQ On
                </label>
              </div>
            </div>
            <div className="uz-fader-bank">
              {GRAPHIC_EQ_FREQUENCIES.map((freq, idx) => (
                <StudioFader
                  key={freq}
                  label={BAND_LABELS[idx]}
                  value={geq.bandsDb[idx] ?? 0}
                  min={-15}
                  max={15}
                  step={0.5}
                  onChange={(db) => setGraphicBand(idx, db)}
                />
              ))}
            </div>
          </section>

          {/* Musical Tone Shaping Knobs + Balance + Master Preamp + Headroom */}
          <section className="uz-panel">
            <div className="uz-panel-header">
              <span className="uz-panel-title">Tone Sculpting, Balance, Preamp &amp; Headroom</span>
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                Drag vertically or scroll wheel · Shift for fine 0.1 dB precision · Double-click to zero
              </span>
            </div>
            <div style={{ display: "flex", justifyContent: "space-around", flexWrap: "wrap", gap: 14, padding: "6px 0" }}>
              <RotaryKnob label="SUB-BASS" value={geq.subBassDb} min={-12} max={12} bipolar unit="dB" onChange={(v) => setMacro("subBassDb", v)} />
              <RotaryKnob label="BASS" value={geq.bassDb} min={-12} max={12} bipolar unit="dB" onChange={(v) => setMacro("bassDb", v)} />
              <RotaryKnob label="MIDRANGE" value={geq.midrangeDb} min={-12} max={12} bipolar unit="dB" onChange={(v) => setMacro("midrangeDb", v)} />
              <RotaryKnob label="VOCAL CLARITY" value={geq.vocalClarityDb} min={-12} max={12} bipolar unit="dB" onChange={(v) => setMacro("vocalClarityDb", v)} />
              <RotaryKnob label="TREBLE" value={geq.trebleDb} min={-12} max={12} bipolar unit="dB" onChange={(v) => setMacro("trebleDb", v)} />
              <div style={{ width: 1, background: "var(--border-subtle)", alignSelf: "stretch" }} />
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
              <RotaryKnob
                label="PREAMP"
                value={profile.dsp.preampDb}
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
              <RotaryKnob
                label="HEADROOM"
                value={
                  profile.dsp.headroomMode === "auto"
                    ? profile.dsp.safetyMarginDb
                    : profile.dsp.manualHeadroomDb
                }
                min={0}
                max={profile.dsp.headroomMode === "auto" ? 6 : 24}
                defaultValue={profile.dsp.headroomMode === "auto" ? 0.3 : 0}
                unit="dB"
                onChange={(v) =>
                  updateProfile((p) => {
                    if (p.dsp.headroomMode === "auto") p.dsp.safetyMarginDb = v;
                    else p.dsp.manualHeadroomDb = v;
                    return p;
                  }, true)
                }
              />
            </div>
          </section>
        </>
      ) : (
        <>
          {/* Advanced Parametric Graph Controls */}
          <section className="uz-panel">
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
                <div className="uz-seg">
                  {(["stereo", "left", "right"] as const).map((c) => (
                    <button key={c} className={channelView === c ? "active" : ""} onClick={() => setChannelView(c)}>
                      {c === "stereo" ? "L+R" : c === "left" ? "L" : "R"}
                    </button>
                  ))}
                </div>
                <div className="uz-seg" title="Gain axis zoom">
                  {([6, 12, 18, 30] as const).map((r) => (
                    <button key={r} className={gainRangeDb === r ? "active" : ""} onClick={() => setGainRangeDb(r)}>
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
                    setFreqZoom([a, b]);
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
                <button className={`uz-btn sm ${showSpectrum ? "active" : ""}`} onClick={() => setShowSpectrum((v) => !v)}>
                  Live Spectrum
                </button>
                <button className={`uz-btn sm ${showIndividual ? "active" : ""}`} onClick={() => setShowIndividual((v) => !v)}>
                  Filter Fill
                </button>
                <button className={`uz-btn sm ${showStockFr ? "active" : ""}`} onClick={() => setShowStockFr((v) => !v)}>
                  Stock FR
                </button>
                <button className={`uz-btn sm ${showTarget ? "active" : ""}`} onClick={() => setShowTarget((v) => !v)}>
                  Target
                </button>
                <button className={`uz-btn sm ${showPredicted ? "active" : ""}`} onClick={() => setShowPredicted((v) => !v)}>
                  Corrected Est.
                </button>
                <button className="uz-btn sm" onClick={() => { setFreqZoom([20, 20000]); setGainRangeDb(18); }}>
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

            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", fontSize: 11, color: "var(--text-muted)", flexWrap: "wrap", gap: 6 }}>
              <span>
                Drag node: Freq/Gain · Wheel on node: Q factor · Double-click empty area: Add filter · Right-click: Context menu
              </span>
              <div style={{ display: "flex", gap: 6 }}>
                <button className="uz-btn sm primary" onClick={() => addFilterAt(1000, 0, "peak")}>
                  <Plus size={12} /> Add Filter ({profile.filters.length}/32)
                </button>
                <button className="uz-btn sm" onClick={load20BandTemplate}>
                  Load 20-Band Bank
                </button>
              </div>
            </div>
          </section>

          {/* Selected Filter Precision Inspector + Filter Bank Table */}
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
                      className={`uz-btn sm ${selectedFilter.enabled ? "active" : ""}`}
                      onClick={() => updateFilterById(selectedFilter.id, { enabled: !selectedFilter.enabled })}
                    >
                      {selectedFilter.enabled ? "Active" : "Bypassed"}
                    </button>
                    <button
                      className={`uz-btn sm ${auditionFilterId === selectedFilter.id ? "active" : ""}`}
                      onClick={() =>
                        setAuditionFilterId(auditionFilterId === selectedFilter.id ? null : selectedFilter.id)
                      }
                    >
                      Solo
                    </button>
                    <button className="uz-btn sm danger" onClick={() => deleteFilterById(selectedFilter.id)}>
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
                  <div style={{ display: "flex", justifyContent: "space-around", paddingTop: 6 }}>
                    <RotaryKnob
                      label="FREQ"
                      value={selectedFilter.frequencyHz}
                      min={20}
                      max={20000}
                      step={1}
                      defaultValue={1000}
                      precision={0}
                      unit="Hz"
                      onChange={(v) => updateFilterById(selectedFilter.id, { frequencyHz: v })}
                    />
                    <RotaryKnob
                      label="GAIN"
                      value={selectedFilter.gainDb}
                      min={-24}
                      max={24}
                      step={0.1}
                      bipolar
                      unit="dB"
                      onChange={(v) => updateFilterById(selectedFilter.id, { gainDb: v })}
                    />
                    <RotaryKnob
                      label="Q FACTOR"
                      value={selectedFilter.q}
                      min={0.1}
                      max={20}
                      step={0.05}
                      defaultValue={1.41}
                      precision={2}
                      onChange={(v) => updateFilterById(selectedFilter.id, { q: v })}
                    />
                    <RotaryKnob
                      label="PREAMP"
                      value={profile.dsp.preampDb}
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
                  </div>
                </>
              ) : (
                <div style={{ padding: 18, color: "var(--text-muted)", textAlign: "center" }}>
                  Double-click anywhere on the graph or click <strong>Add Filter</strong> to create a parametric filter.
                </div>
              )}
            </section>

            {/* Parametric Filter Bank List */}
            <section className="uz-panel">
              <div className="uz-panel-header">
                <span className="uz-panel-title">Active Parametric Filters ({profile.filters.length})</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>Click row to inspect</span>
              </div>
              <div style={{ maxHeight: 195, overflowY: "auto", display: "flex", flexDirection: "column", gap: 4 }}>
                {profile.filters.map((f, i) => (
                  <div
                    key={f.id}
                    onClick={() => setSelectedFilterId(f.id)}
                    style={{
                      display: "grid",
                      gridTemplateColumns: "28px 78px 80px 72px 60px 56px 28px",
                      alignItems: "center",
                      gap: 6,
                      padding: "5px 8px",
                      borderRadius: 5,
                      cursor: "pointer",
                      background:
                        selectedFilter?.id === f.id ? "var(--accent-dim)" : "var(--bg-well)",
                      border: `1px solid ${selectedFilter?.id === f.id ? "var(--accent)" : "var(--border-subtle)"}`,
                      opacity: f.enabled ? 1 : 0.45,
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
                    <span className="mono" style={{ color: f.gainDb > 0 ? "var(--accent-bright)" : f.gainDb < 0 ? "var(--accent-warm)" : "var(--text-secondary)" }}>
                      {f.gainDb >= 0 ? "+" : ""}
                      {f.gainDb.toFixed(1)} dB
                    </span>
                    <span className="mono">Q {f.q.toFixed(2)}</span>
                    <span style={{ fontSize: 10.5, textTransform: "uppercase", color: "var(--text-secondary)" }}>
                      {f.channel === "stereo" ? "L+R" : f.channel}
                    </span>
                    <button
                      className="uz-btn sm"
                      style={{ height: 22, padding: 0 }}
                      title="Delete filter"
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
                  <div style={{ padding: 20, textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
                    Flat parametric bank (0 filters). Double-click the graph or click Load 20-Band Bank.
                  </div>
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </div>
  );
};
