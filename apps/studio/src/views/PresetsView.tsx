import React, { useMemo, useState } from "react";
import {
  Bookmark,
  Copy,
  Download,
  FileUp,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import { bridge } from "../api/bridge";
import {
  normalizeAndValidateProfile,
  parseAndValidateImportedProfileJson,
} from "../state/profileValidation";
import { useUzjam } from "../state/useUzjamStore";
import type { PresetEntry, UzjamProfile } from "../types/uzjam";

function downloadText(filename: string, text: string, mime = "application/json") {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const PresetsView: React.FC = () => {
  const {
    isDesktop,
    presets,
    profile,
    preferences,
    auditionFilterId,
    activeSampleRateHz,
    selectPreset,
    savePresetEntry,
    deletePresetEntry,
    restoreDefaultPresets,
    replaceProfile,
    updatePreferences,
    notify,
  } = useUzjam();

  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("All");
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("Custom");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState("");

  const categories = useMemo(() => {
    const set = new Set<string>(["All", "Favorites"]);
    presets.forEach((p) => set.add(p.category));
    return Array.from(set);
  }, [presets]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return presets.filter((p) => {
      if (category === "Favorites" && !p.isFavorite) return false;
      if (category !== "All" && category !== "Favorites" && p.category !== category) return false;
      if (q && !`${p.name} ${p.category} ${p.description}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [presets, search, category]);

  const handleSaveCurrent = async () => {
    const name = newName.trim() || `${profile.name} Copy`;
    const id = `user-${Date.now().toString(36)}`;
    const copy = normalizeAndValidateProfile({
      ...JSON.parse(JSON.stringify(profile)),
      id,
      name,
    });
    await savePresetEntry({
      id,
      name,
      category: newCategory,
      description: `User-saved profile (${copy.filters.length} parametric filters, ${copy.dsp.bankLayout ?? 10}-band layout, ${copy.dsp.chain.graphicEq.enabled ? "10-band GEQ active" : "GEQ flat"}).`,
      isBuiltin: false,
      isFavorite: false,
      profile: copy,
    });
    updatePreferences({ activePresetId: id });
    setNewName("");
    notify(
      `Saved preset "${name}" to ${isDesktop ? "local SQLite library" : "browser local storage"}`,
      "safe",
    );
  };

  const handleImportFile = async (file: File) => {
    try {
      const text = await file.text();
      let importedProfile: UzjamProfile;
      if (file.name.toLowerCase().endsWith(".json")) {
        // Strict canonical validation + explicit v1->chain migration BEFORE mutating state or storage
        importedProfile = parseAndValidateImportedProfileJson(text);
      } else {
        const parsedApo = await bridge.parseAutoEq(text, file.name.replace(/\.[^.]+$/, ""));
        importedProfile = normalizeAndValidateProfile(parsedApo);
      }
      const id = `imp-${Date.now().toString(36)}`;
      const normalized = normalizeAndValidateProfile({
        ...importedProfile,
        id,
        name: importedProfile.name || file.name.replace(/\.[^.]+$/, ""),
      });
      const entry: PresetEntry = {
        id,
        name: normalized.name,
        category: "Imported",
        description: `Imported from ${file.name} (${normalized.filters.length} filters preserved losslessly)`,
        isBuiltin: false,
        isFavorite: false,
        profile: normalized,
      };
      await savePresetEntry(entry);
      replaceProfile(normalized, true);
      updatePreferences({ activePresetId: id });
      notify(`Imported & validated preset "${entry.name}"`, "safe");
    } catch (e) {
      // Invalid imports never mutate active profile or storage
      notify(`Import rejected (workspace preserved): ${String(e)}`, "danger");
    }
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Header */}
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Bookmark size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Preset Library &amp; Portable Profiles</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
              Local SQLite database · Portable .uzjam.json &amp; Equalizer APO / AutoEQ .txt import/export
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <label className="uz-btn sm" style={{ cursor: "pointer" }}>
            <FileUp size={13} /> Import JSON / APO .txt
            <input
              type="file"
              accept=".json,.txt"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportFile(f);
                e.target.value = "";
              }}
            />
          </label>
          <button
            type="button"
            className="uz-btn sm"
            onClick={() => downloadText(`${profile.name.replace(/\s+/g, "-")}.uzjam.json`, JSON.stringify(profile, null, 2))}
          >
            <Download size={13} /> Export JSON
          </button>
          <button
            type="button"
            className="uz-btn sm"
            onClick={async () => {
              const txt = await bridge.exportAutoEq(
                profile,
                null,
                activeSampleRateHz,
                auditionFilterId,
              );
              downloadText(`${profile.name.replace(/\s+/g, "-")}-apo.txt`, txt, "text/plain");
            }}
          >
            <Download size={13} /> Export APO .txt
          </button>
          <button type="button" className="uz-btn sm" onClick={() => void restoreDefaultPresets()}>
            <RotateCcw size={13} /> Restore Defaults
          </button>
        </div>
      </div>

      {/* Save Current Tuning Bar */}
      <section className="uz-panel" style={{ flexDirection: "row", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
        <input
          className="uz-input"
          style={{ flex: 1, minWidth: 200 }}
          placeholder="Save current EQ & DSP chain as new preset..."
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
        />
        <select className="uz-select" value={newCategory} onChange={(e) => setNewCategory(e.target.value)}>
          <option value="Custom">Custom</option>
          <option value="Headphone">Headphone</option>
          <option value="Studio">Studio</option>
          <option value="Bass">Bass</option>
          <option value="Gaming">Gaming</option>
          <option value="Cinema">Cinema</option>
          <option value="Vocal">Vocal</option>
        </select>
        <button className="uz-btn primary" onClick={() => void handleSaveCurrent()}>
          <Plus size={13} /> Save Preset
        </button>
      </section>

      {/* Filter & Search Bar */}
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <div style={{ display: "flex", gap: 5, flexWrap: "wrap" }}>
          {categories.map((cat) => (
            <button
              key={cat}
              className={`uz-btn sm ${category === cat ? "primary" : ""}`}
              onClick={() => setCategory(cat)}
            >
              {cat}
            </button>
          ))}
        </div>
        <div style={{ position: "relative" }}>
          <Search size={13} style={{ position: "absolute", left: 9, top: "50%", transform: "translateY(-50%)", color: "var(--text-muted)" }} />
          <input
            className="uz-input"
            style={{ paddingLeft: 28, width: 230 }}
            placeholder="Search presets..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      {/* Preset Cards Grid */}
      <div className="uz-grid-3">
        {filtered.map((preset) => {
          const active = preferences.activePresetId === preset.id;
          return (
            <section
              key={preset.id}
              className="uz-panel"
              style={{
                borderColor: active ? "var(--accent)" : undefined,
                justifyContent: "space-between",
              }}
            >
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 6 }}>
                  {renamingId === preset.id ? (
                    <div style={{ display: "flex", gap: 4, flex: 1 }}>
                      <input
                        className="uz-input"
                        style={{ height: 24, flex: 1 }}
                        value={renameText}
                        onChange={(e) => setRenameText(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && renameText.trim()) {
                            void savePresetEntry({
                              ...preset,
                              name: renameText.trim(),
                              profile: { ...preset.profile, name: renameText.trim() },
                            });
                            setRenamingId(null);
                          }
                        }}
                      />
                      <button
                        className="uz-btn sm primary"
                        onClick={() => {
                          if (renameText.trim()) {
                            void savePresetEntry({
                              ...preset,
                              name: renameText.trim(),
                              profile: { ...preset.profile, name: renameText.trim() },
                            });
                          }
                          setRenamingId(null);
                        }}
                      >
                        OK
                      </button>
                    </div>
                  ) : (
                    <strong style={{ fontSize: 13.5 }}>{preset.name}</strong>
                  )}
                  <button
                    className="uz-btn sm"
                    style={{ padding: "0 6px", color: preset.isFavorite ? "var(--accent-warm)" : "var(--text-muted)" }}
                    title="Favorite"
                    onClick={() => void savePresetEntry({ ...preset, isFavorite: !preset.isFavorite })}
                  >
                    <Star size={13} fill={preset.isFavorite ? "currentColor" : "none"} />
                  </button>
                </div>

                <div style={{ display: "flex", gap: 5 }}>
                  <span className="uz-badge accent">{preset.category}</span>
                  <span className="uz-badge">{preset.profile.filters.length} PEQ</span>
                  {preset.profile.dsp.chain.graphicEq.enabled && <span className="uz-badge">10-Band</span>}
                </div>

                <p style={{ margin: 0, fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.4 }}>
                  {preset.description}
                </p>
              </div>

              <div style={{ display: "flex", gap: 5, flexWrap: "wrap", paddingTop: 6 }}>
                <button
                  className={`uz-btn sm ${active ? "primary" : ""}`}
                  style={{ flex: 1 }}
                  onClick={() => selectPreset(preset.id)}
                >
                  {active ? "Active" : "Load"}
                </button>
                <button
                  className="uz-btn sm"
                  title="Rename"
                  onClick={() => {
                    setRenamingId(preset.id);
                    setRenameText(preset.name);
                  }}
                >
                  Rename
                </button>
                <button
                  className="uz-btn sm"
                  title="Duplicate"
                  onClick={() => {
                    const dupId = `dup-${Date.now().toString(36)}`;
                    const dupProf = JSON.parse(JSON.stringify(preset.profile)) as UzjamProfile;
                    dupProf.id = dupId;
                    dupProf.name = `${preset.name} (Copy)`;
                    void savePresetEntry({
                      ...preset,
                      id: dupId,
                      name: dupProf.name,
                      isBuiltin: false,
                      profile: dupProf,
                    });
                    notify(`Duplicated "${preset.name}"`, "safe");
                  }}
                >
                  <Copy size={12} />
                </button>
                {!preset.isBuiltin && (
                  <button
                    className="uz-btn sm danger"
                    title="Delete preset"
                    onClick={() => void deletePresetEntry(preset.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                )}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
};
