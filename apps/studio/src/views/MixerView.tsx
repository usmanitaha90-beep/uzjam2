import React from "react";
import { Info, RefreshCw, SlidersHorizontal, Volume2, VolumeX } from "lucide-react";
import { useUzjam } from "../state/useUzjamStore";

function appInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return name.slice(0, 2).toUpperCase() || "AP";
}

function appBadgeColor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.includes("chrome")) return "#4285f4";
  if (lower.includes("edge")) return "#0ea5e9";
  if (lower.includes("firefox")) return "#f97316";
  if (lower.includes("spotify")) return "#22c55e";
  if (lower.includes("discord")) return "#6366f1";
  if (lower.includes("uzjam")) return "#e5a138";
  if (lower.includes("system")) return "#64748b";
  return "#3b82f6";
}

export const MixerView: React.FC = () => {
  const { isDesktop, sessions, setSessionVol, masterVolume, setMasterVolume, refreshHardware } = useUzjam();

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      <div className="uz-panel" style={{ padding: "10px 14px", flexDirection: "row", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <SlidersHorizontal size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Windows Application Audio Mixer</div>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              {isDesktop
                ? "Live per-application Windows Core Audio session levels, volume faders, and instant mute"
                : "Windows-only feature — browser sessions control Master Playback Volume below (use Desktop app for per-app sessions)"}
            </div>
          </div>
        </div>
        <button type="button" className="uz-btn sm" disabled={!isDesktop} onClick={() => void refreshHardware()}>
          <RefreshCw size={13} /> {isDesktop ? `Refresh Sessions (${sessions.length})` : "Desktop Only"}
        </button>
      </div>

      {/* Master Bus Strip */}
      <section className="uz-panel" style={{ flexDirection: "row", alignItems: "center", gap: 16 }}>
        <div
          style={{
            width: 38,
            height: 38,
            borderRadius: 8,
            background: "var(--accent)",
            color: "#06090e",
            display: "grid",
            placeItems: "center",
            fontWeight: 900,
          }}
        >
          MST
        </div>
        <div style={{ width: 170 }}>
          <div style={{ fontWeight: 700 }}>Master Output Bus</div>
          <div style={{ fontSize: 11, color: "var(--text-muted)" }}>Windows Default Endpoint</div>
        </div>
        <input
          className="uz-range"
          type="range"
          min={0}
          max={100}
          style={{ flex: 1 }}
          value={Math.round(masterVolume.volumeScalar * 100)}
          onChange={(e) => void setMasterVolume(Number(e.target.value) / 100, undefined)}
        />
        <span className="mono" style={{ width: 46, textAlign: "right", fontWeight: 700 }}>
          {Math.round(masterVolume.volumeScalar * 100)}%
        </span>
        <button
          className={`uz-btn sm ${masterVolume.muted ? "danger" : ""}`}
          onClick={() => void setMasterVolume(undefined, !masterVolume.muted)}
        >
          {masterVolume.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
          {masterVolume.muted ? "Muted" : "Mute"}
        </button>
      </section>

      {/* Active Audio Applications */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Active &amp; Recent Audio Applications</span>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            Real-time WASAPI IAudioSessionManager2 peak &amp; gain control
          </span>
        </div>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {sessions.map((s) => {
            const pct = Math.round(s.volumeScalar * 100);
            const peakPct = Math.min(100, Math.round(s.peakLevel * 100));
            return (
              <div
                key={s.sessionId}
                className="uz-well"
                style={{
                  display: "grid",
                  gridTemplateColumns: "38px 200px 1fr 50px 76px",
                  gap: 12,
                  alignItems: "center",
                }}
              >
                <div
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 7,
                    background: appBadgeColor(s.appName),
                    color: "#fff",
                    display: "grid",
                    placeItems: "center",
                    fontWeight: 800,
                    fontSize: 12,
                  }}
                >
                  {appInitials(s.appName)}
                </div>

                <div style={{ minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    <span className={`uz-led ${s.state === "active" ? "on" : ""}`} />
                    <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {s.appName}
                    </strong>
                  </div>
                  <div className="mono" style={{ fontSize: 10.5, color: "var(--text-muted)" }}>
                    PID {s.pid} · {s.state.toUpperCase()}
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  <input
                    className="uz-range"
                    type="range"
                    min={0}
                    max={100}
                    aria-label={`${s.appName} volume`}
                    value={pct}
                    onChange={(e) => void setSessionVol(s.sessionId, Number(e.target.value) / 100, undefined)}
                  />
                  {/* Live real-time peak meter bar */}
                  <div style={{ height: 5, background: "rgba(255,255,255,0.06)", borderRadius: 3, overflow: "hidden" }}>
                    <div
                      style={{
                        width: `${s.muted ? 0 : peakPct}%`,
                        height: "100%",
                        background: peakPct > 88 ? "var(--danger)" : peakPct > 65 ? "var(--warn)" : "var(--safe)",
                        transition: "width 80ms linear",
                      }}
                    />
                  </div>
                </div>

                <span className="mono" style={{ textAlign: "right", fontWeight: 700, fontSize: 12.5 }}>
                  {pct}%
                </span>

                <button
                  className={`uz-btn sm ${s.muted ? "danger" : ""}`}
                  onClick={() => void setSessionVol(s.sessionId, undefined, !s.muted)}
                >
                  {s.muted ? <VolumeX size={13} /> : <Volume2 size={13} />}
                  {s.muted ? "Muted" : "Mute"}
                </button>
              </div>
            );
          })}
          {!sessions.length && (
            <div style={{ padding: 28, textAlign: "center", color: "var(--text-muted)" }}>
              No active audio sessions currently playing on the default output device. Start playback in Chrome, Edge, Spotify, or a game to see it here immediately.
            </div>
          )}
        </div>
      </section>

      {/* Honest OS Capability Note */}
      <div className="uz-panel" style={{ flexDirection: "row", alignItems: "flex-start", gap: 10, padding: "10px 14px" }}>
        <Info size={16} color="var(--accent-bright)" style={{ flexShrink: 0, marginTop: 2 }} />
        <div style={{ fontSize: 11.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
          <strong>Windows OS Capability Note:</strong> Per-application volume, mute, and real-time metering are natively supported via Windows Core Audio (<code>IAudioSessionManager2</code>). Per-application output routing is managed by Windows Sound Settings (<code>ms-settings:apps-volume</code>), and isolated per-application EQ requires either the Chrome Exact-Tab Bridge or dedicated virtual audio endpoints per app.
        </div>
      </div>
    </div>
  );
};
