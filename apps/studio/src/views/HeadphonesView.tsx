import React, { useMemo, useState } from "react";
import {
  CheckCircle2,
  Download,
  FileUp,
  Headphones,
  Plus,
  Sliders,
  Trash2,
} from "lucide-react";
import { bridge } from "../api/bridge";
import { useUzjam } from "../state/useUzjamStore";
import type { CurvePoint, HeadphoneModel, PresetEntry } from "../types/uzjam";

function downloadText(filename: string, content: string, mime = "text/plain") {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const HeadphonesView: React.FC = () => {
  const {
    headphones,
    targets,
    presets,
    inventory,
    preferences,
    activeSampleRateHz,
    auditionFilterId,
    updatePreferences,
    saveHeadphone,
    deleteHeadphone,
    saveTargetCurve,
    savePresetEntry,
    selectPreset,
    replaceProfile,
    profile,
    notify,
  } = useUzjam();

  const [selectedId, setSelectedId] = useState<string>(
    preferences.activeHeadphoneId || headphones[0]?.id || "",
  );
  const [compareIds, setCompareIds] = useState<string[]>([]);
  const [showAddForm, setShowAddForm] = useState(false);
  const [newHp, setNewHp] = useState({
    brand: "",
    model: "",
    formFactor: "Open-Back Over-Ear",
    driverType: "Dynamic",
    impedanceOhms: "32",
  });
  const [showCustomTarget, setShowCustomTarget] = useState(false);
  const [customTargetName, setCustomTargetName] = useState("My Custom Target");
  const [customTargetBass, setCustomTargetBass] = useState(4);
  const [customTargetTreble, setCustomTargetTreble] = useState(-1);

  const selected = headphones.find((h) => h.id === selectedId) || headphones[0] || null;
  const activeTarget =
    targets.find((t) => t.id === (selected?.preferredTargetId || "harman-oe-2018")) ||
    targets[0] ||
    null;

  const handleAddHeadphone = async () => {
    if (!newHp.brand.trim() || !newHp.model.trim()) return;
    const id = `hp-${Date.now().toString(36)}`;
    const entry: HeadphoneModel = {
      id,
      brand: newHp.brand.trim(),
      model: newHp.model.trim(),
      formFactor: newHp.formFactor,
      driverType: newHp.driverType,
      impedanceOhms: Number(newHp.impedanceOhms) || null,
      notes: "Custom headphone added to personal collection. Import verified FR measurement or AutoEQ TXT.",
      measurement: null,
      linkedOutputDeviceId: null,
      preferredTargetId: "harman-oe-2018",
      presetIds: ["builtin-reference", "builtin-deep-bass", "builtin-vocal-clarity", "builtin-gaming"],
      activePresetId: "builtin-reference",
    };
    await saveHeadphone(entry);
    setSelectedId(id);
    updatePreferences({ activeHeadphoneId: id });
    setShowAddForm(false);
    setNewHp({ brand: "", model: "", formFactor: "Open-Back Over-Ear", driverType: "Dynamic", impedanceOhms: "32" });
    notify(`Added ${entry.brand} ${entry.model} to collection`, "safe");
  };

  const handleImportMeasurement = async (file: File) => {
    if (!selected) return;
    try {
      const text = await file.text();
      const dataset = await bridge.parseMeasurement(text, `Imported: ${file.name}`);
      await saveHeadphone({ ...selected, measurement: dataset });
      notify(
        `Imported ${dataset.points.length} measured FR points for ${selected.brand} ${selected.model}`,
        "safe",
      );
    } catch (e) {
      notify(String(e), "danger");
    }
  };

  const handleImportAutoEq = async (file: File) => {
    if (!selected) return;
    try {
      const text = await file.text();
      const name = `${selected.brand} ${selected.model} — ${file.name.replace(/\.[^.]+$/, "")}`;
      const imported = await bridge.parseAutoEq(text, name);
      const presetId = `hp-eq-${Date.now().toString(36)}`;
      imported.id = presetId;
      imported.deviceBinding = {
        headphoneId: selected.id,
        outputDeviceId: selected.linkedOutputDeviceId ?? null,
      };
      const entry: PresetEntry = {
        id: presetId,
        name,
        category: "Headphone",
        description: `Imported AutoEQ / Equalizer APO profile for ${selected.brand} ${selected.model}`,
        isBuiltin: false,
        isFavorite: true,
        profile: imported,
      };
      await savePresetEntry(entry);
      const updatedHp: HeadphoneModel = {
        ...selected,
        presetIds: Array.from(new Set([presetId, ...selected.presetIds])),
        activePresetId: presetId,
      };
      await saveHeadphone(updatedHp);
      replaceProfile(imported, true);
      updatePreferences({ activeHeadphoneId: selected.id, activePresetId: presetId });
      notify(`Imported ${imported.filters.length} AutoEQ filters for ${selected.model}`, "safe");
    } catch (e) {
      notify(String(e), "danger");
    }
  };

  const handleCreateCustomTarget = async () => {
    const id = `target-custom-${Date.now().toString(36)}`;
    const points: CurvePoint[] = [
      { frequencyHz: 20, db: customTargetBass },
      { frequencyHz: 60, db: customTargetBass },
      { frequencyHz: 150, db: customTargetBass * 0.35 },
      { frequencyHz: 400, db: 0 },
      { frequencyHz: 1000, db: 0 },
      { frequencyHz: 3000, db: 6.5 },
      { frequencyHz: 6000, db: 2.5 + customTargetTreble * 0.4 },
      { frequencyHz: 10000, db: customTargetTreble },
      { frequencyHz: 16000, db: -3.5 + customTargetTreble },
      { frequencyHz: 20000, db: -6 + customTargetTreble },
    ];
    await saveTargetCurve({
      id,
      name: customTargetName.trim() || "Custom Target",
      category: "Custom",
      description: `User-defined custom preference target (Bass ${customTargetBass >= 0 ? "+" : ""}${customTargetBass} dB, Treble ${customTargetTreble >= 0 ? "+" : ""}${customTargetTreble} dB).`,
      source: "User-defined custom target",
      isCustom: true,
      points,
    });
    if (selected) {
      await saveHeadphone({ ...selected, preferredTargetId: id });
    }
    setShowCustomTarget(false);
    notify(`Created custom target "${customTargetName}"`, "safe");
  };

  // Build SVG comparison chart paths
  const chartPaths = useMemo(() => {
    const W = 720;
    const H = 200;
    const padL = 36;
    const padR = 14;
    const padT = 14;
    const padB = 22;
    const pw = W - padL - padR;
    const ph = H - padT - padB;
    const toX = (f: number) => padL + ((Math.log10(Math.max(20, f)) - Math.log10(20)) / 3) * pw;
    const toY = (db: number) => padT + ((15 - Math.max(-15, Math.min(15, db))) / 30) * ph;
    const buildPath = (pts: CurvePoint[]) =>
      pts.map((p, i) => `${i === 0 ? "M" : "L"}${toX(p.frequencyHz).toFixed(1)},${toY(p.db).toFixed(1)}`).join(" ");

    const items: { label: string; color: string; dashed?: boolean; d: string }[] = [];
    if (activeTarget) {
      items.push({ label: `Target: ${activeTarget.name}`, color: "#34d399", dashed: true, d: buildPath(activeTarget.points) });
    }
    const palette = ["#60a5fa", "#f59e0b", "#c084fc", "#f472b6"];
    const shownIds = Array.from(new Set([selected?.id, ...compareIds].filter(Boolean) as string[]));
    shownIds.forEach((id, idx) => {
      const hp = headphones.find((h) => h.id === id);
      if (hp?.measurement?.points.length) {
        items.push({
          label: `${hp.brand} ${hp.model} (Measured)`,
          color: palette[idx % palette.length],
          d: buildPath(hp.measurement.points),
        });
      }
    });
    return { W, H, padL, padT, pw, ph, toX, toY, items };
  }, [activeTarget, selected, compareIds, headphones]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Header */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Headphones size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Headphone Profile System</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Personal headphone collection · Verified FR &amp; AutoEQ imports · Standard &amp; custom target curves · Zero fabricated measurements
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <button className="uz-btn sm" onClick={() => setShowCustomTarget((v) => !v)}>
            <Sliders size={12} /> Custom Target
          </button>
          <button className="uz-btn sm primary" onClick={() => setShowAddForm((v) => !v)}>
            <Plus size={12} /> Add Headphone
          </button>
        </div>
      </div>

      {showAddForm && (
        <div className="uz-panel" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "end", gap: 8 }}>
          <input className="uz-input" placeholder="Brand (e.g. Sennheiser)" value={newHp.brand} onChange={(e) => setNewHp({ ...newHp, brand: e.target.value })} />
          <input className="uz-input" placeholder="Model (e.g. HD 800 S)" value={newHp.model} onChange={(e) => setNewHp({ ...newHp, model: e.target.value })} />
          <input className="uz-input" placeholder="Form factor" value={newHp.formFactor} onChange={(e) => setNewHp({ ...newHp, formFactor: e.target.value })} />
          <input className="uz-input" placeholder="Driver type" value={newHp.driverType} onChange={(e) => setNewHp({ ...newHp, driverType: e.target.value })} />
          <input className="uz-input" style={{ width: 90 }} placeholder="Ohms" value={newHp.impedanceOhms} onChange={(e) => setNewHp({ ...newHp, impedanceOhms: e.target.value })} />
          <button className="uz-btn primary" onClick={() => void handleAddHeadphone()}>Save</button>
          <button className="uz-btn" onClick={() => setShowAddForm(false)}>Cancel</button>
        </div>
      )}

      {showCustomTarget && (
        <div className="uz-panel" style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 12 }}>
          <input className="uz-input" value={customTargetName} onChange={(e) => setCustomTargetName(e.target.value)} placeholder="Target name" />
          <label style={{ fontSize: 12 }}>
            Bass Tilt ({customTargetBass >= 0 ? "+" : ""}{customTargetBass} dB)
            <input className="uz-range" type="range" min={-6} max={12} step={0.5} value={customTargetBass} onChange={(e) => setCustomTargetBass(Number(e.target.value))} />
          </label>
          <label style={{ fontSize: 12 }}>
            Treble Tilt ({customTargetTreble >= 0 ? "+" : ""}{customTargetTreble} dB)
            <input className="uz-range" type="range" min={-8} max={8} step={0.5} value={customTargetTreble} onChange={(e) => setCustomTargetTreble(Number(e.target.value))} />
          </label>
          <button className="uz-btn primary" onClick={() => void handleCreateCustomTarget()}>Save Custom Target</button>
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "320px 1fr", gap: "var(--gap)" }}>
        {/* Left: Personal Collection List */}
        <section className="uz-panel" style={{ maxHeight: 610, overflowY: "auto" }}>
          <div className="uz-panel-header">
            <span className="uz-panel-title">Collection ({headphones.length})</span>
            <span style={{ fontSize: 10.5, color: "var(--text-muted)" }}>Click to inspect</span>
          </div>
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {headphones.map((hp) => {
              const isSelected = hp.id === selected?.id;
              const isActive = hp.id === preferences.activeHeadphoneId;
              const isComparing = compareIds.includes(hp.id);
              return (
                <div
                  key={hp.id}
                  onClick={() => setSelectedId(hp.id)}
                  style={{
                    padding: "9px 10px",
                    borderRadius: 6,
                    cursor: "pointer",
                    background: isSelected ? "var(--accent-dim)" : "var(--bg-well)",
                    border: `1px solid ${isSelected ? "var(--accent)" : "var(--border-subtle)"}`,
                    display: "flex",
                    flexDirection: "column",
                    gap: 4,
                  }}
                >
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <strong style={{ fontSize: 12.5 }}>
                      {hp.brand} {hp.model}
                    </strong>
                    {isActive && <span className="uz-badge safe">ACTIVE</span>}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-secondary)" }}>
                    {hp.formFactor} · {hp.driverType}
                    {hp.impedanceOhms ? ` · ${hp.impedanceOhms} Ω` : ""}
                  </div>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 2 }}>
                    <span className={`uz-badge ${hp.measurement ? "safe" : ""}`} style={{ fontSize: 9.5 }}>
                      {hp.measurement ? `FR: ${hp.measurement.points.length} pts` : "No FR imported"}
                    </span>
                    {!isSelected && (
                      <button
                        className={`uz-btn sm ${isComparing ? "active" : ""}`}
                        style={{ height: 22, fontSize: 10 }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCompareIds((prev) =>
                            prev.includes(hp.id) ? prev.filter((x) => x !== hp.id) : [...prev.slice(-2), hp.id],
                          );
                        }}
                      >
                        {isComparing ? "Comparing" : "+ Compare"}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        {/* Right: Selected Headphone Detail, Presets, Device Link & Comparison Graph */}
        {selected && (
          <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
            <section className="uz-panel">
              <div className="uz-panel-header" style={{ flexWrap: "wrap" }}>
                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>
                    {selected.brand} {selected.model}
                  </div>
                  <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                    {selected.formFactor} · {selected.driverType}
                    {selected.impedanceOhms ? ` · ${selected.impedanceOhms} Ω` : ""}
                  </div>
                </div>
                <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                  <button
                    className={`uz-btn sm ${preferences.activeHeadphoneId === selected.id ? "primary" : ""}`}
                    onClick={() => {
                      updatePreferences({ activeHeadphoneId: selected.id });
                      notify(`Active headphone set to ${selected.brand} ${selected.model}`, "safe");
                    }}
                  >
                    <CheckCircle2 size={13} />
                    {preferences.activeHeadphoneId === selected.id ? "Active Profile" : "Set Active"}
                  </button>
                  <label className="uz-btn sm" style={{ cursor: "pointer" }}>
                    <FileUp size={13} /> Import AutoEQ / APO (.txt)
                    <input
                      type="file"
                      accept=".txt"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportAutoEq(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <label className="uz-btn sm" style={{ cursor: "pointer" }}>
                    <FileUp size={13} /> Import FR Data (.csv/.txt)
                    <input
                      type="file"
                      accept=".csv,.txt"
                      hidden
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        if (f) void handleImportMeasurement(f);
                        e.target.value = "";
                      }}
                    />
                  </label>
                  <button
                    type="button"
                    className="uz-btn sm"
                    onClick={async () => {
                      const apo = await bridge.exportAutoEq(
                        profile,
                        null,
                        activeSampleRateHz,
                        auditionFilterId,
                      );
                      downloadText(`${selected.brand}-${selected.model}-uzjam.txt`, apo);
                    }}
                  >
                    <Download size={13} /> Export APO
                  </button>
                  <button
                    className="uz-btn sm danger"
                    onClick={() => void deleteHeadphone(selected.id)}
                    title="Remove headphone"
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="uz-grid-2">
                <div className="uz-well">
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 4 }}>ASSOCIATED OUTPUT DEVICE</div>
                  <select
                    className="uz-select"
                    style={{ width: "100%" }}
                    value={selected.linkedOutputDeviceId || ""}
                    onChange={(e) =>
                      void saveHeadphone({ ...selected, linkedOutputDeviceId: e.target.value || null })
                    }
                  >
                    <option value="">Not bound to a specific output device</option>
                    {(inventory?.outputDevices || []).map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="uz-well">
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 4 }}>TARGET CURVE</div>
                  <select
                    className="uz-select"
                    style={{ width: "100%" }}
                    value={selected.preferredTargetId}
                    onChange={(e) =>
                      void saveHeadphone({ ...selected, preferredTargetId: e.target.value })
                    }
                  >
                    {targets.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.name} ({t.category})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Listening Presets Assigned to this Headphone */}
              <div>
                <div style={{ fontSize: 10.5, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.08em", marginBottom: 6 }}>
                  HEADPHONE LISTENING PROFILES (REFERENCE / BASS / GAMING / VOCAL / IMPORTED)
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {selected.presetIds.map((pid) => {
                    const pr = presets.find((p) => p.id === pid);
                    if (!pr) return null;
                    return (
                      <button
                        key={pid}
                        className={`uz-btn sm ${preferences.activePresetId === pid ? "primary" : ""}`}
                        onClick={() => {
                          selectPreset(pid);
                          void saveHeadphone({ ...selected, activePresetId: pid });
                          updatePreferences({ activeHeadphoneId: selected.id });
                        }}
                      >
                        {pr.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            </section>

            {/* Headphone Frequency Response & Target Curve Comparison Chart */}
            <section className="uz-panel">
              <div className="uz-panel-header">
                <span className="uz-panel-title">Frequency Response &amp; Target Curve Comparison</span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  {selected.measurement
                    ? `Source: ${selected.measurement.sourceLabel}`
                    : "Awaiting user-imported FR CSV/TXT (stock measurements are never fabricated)"}
                </span>
              </div>
              <svg viewBox={`0 0 ${chartPaths.W} ${chartPaths.H}`} style={{ width: "100%", height: 210, background: "#080a0f", borderRadius: 6, border: "1px solid var(--border-subtle)" }}>
                {[-12, -6, 0, 6, 12].map((db) => (
                  <g key={db}>
                    <line
                      x1={chartPaths.padL}
                      x2={chartPaths.padL + chartPaths.pw}
                      y1={chartPaths.toY(db)}
                      y2={chartPaths.toY(db)}
                      stroke={db === 0 ? "rgba(255,255,255,0.22)" : "rgba(255,255,255,0.06)"}
                    />
                    <text x={chartPaths.padL - 5} y={chartPaths.toY(db) + 3} fontSize="9" fill="#64748b" textAnchor="end">
                      {db > 0 ? `+${db}` : db}
                    </text>
                  </g>
                ))}
                {[20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000].map((f) => (
                  <g key={f}>
                    <line
                      x1={chartPaths.toX(f)}
                      x2={chartPaths.toX(f)}
                      y1={chartPaths.padT}
                      y2={chartPaths.padT + chartPaths.ph}
                      stroke="rgba(255,255,255,0.06)"
                    />
                    <text x={chartPaths.toX(f)} y={chartPaths.H - 6} fontSize="9" fill="#64748b" textAnchor="middle">
                      {f >= 1000 ? `${f / 1000}k` : f}
                    </text>
                  </g>
                ))}
                {chartPaths.items.map((item) => (
                  <path
                    key={item.label}
                    d={item.d}
                    fill="none"
                    stroke={item.color}
                    strokeWidth={item.dashed ? 1.6 : 2.1}
                    strokeDasharray={item.dashed ? "5 4" : undefined}
                  />
                ))}
              </svg>
              <div style={{ display: "flex", gap: 12, flexWrap: "wrap", fontSize: 11 }}>
                {chartPaths.items.map((it) => (
                  <span key={it.label} style={{ color: it.color }}>
                    {it.dashed ? "╌" : "━"} {it.label}
                  </span>
                ))}
              </div>
              {activeTarget && (
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                  Target Source: {activeTarget.source} — {activeTarget.description}
                </div>
              )}
            </section>
          </div>
        )}
      </div>
    </div>
  );
};
