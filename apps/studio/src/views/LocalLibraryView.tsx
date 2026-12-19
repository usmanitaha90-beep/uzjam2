import React from "react";
import {
  Disc3,
  FileAudio,
  FolderPlus,
  Globe,
  Pause,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from "lucide-react";
import { useUzjam } from "../state/useUzjamStore";

function fmtTime(sec: number | null | undefined): string {
  if (sec == null || !Number.isFinite(sec) || sec < 0) return "—";
  const mins = Math.floor(sec / 60);
  const rem = Math.floor(sec % 60);
  return `${mins}:${String(rem).padStart(2, "0")}`;
}

export const LocalLibraryView: React.FC = () => {
  const {
    isDesktop,
    localLibrary,
    browserPlayback,
    importLocalAudioFiles,
    playLocalTrack,
    toggleLocalPlayPause,
    seekLocalTrack,
    stopLocalAudio,
    removeLocalTrack,
    clearLocalLibrary,
    startBrowserTabCapture,
    stopBrowserTabCapture,
  } = useUzjam();

  const currentTrack =
    localLibrary.find((t) => t.id === browserPlayback.currentTrackId) ?? null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: "var(--gap)" }}>
      {/* Header */}
      <div
        className="uz-panel"
        style={{
          padding: "10px 14px",
          flexDirection: "row",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <Disc3 size={16} color="var(--accent-bright)" />
          <div>
            <div style={{ fontWeight: 700, fontSize: 14 }}>
              Local Audio Library &amp; Browser Tab Capture
            </div>
            <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
              Real local file playback with parsed audio metadata, reconnectable library, and Web Audio 5 ms look-ahead limiter
            </div>
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <label className="uz-btn sm primary" style={{ cursor: "pointer" }}>
            <FolderPlus size={13} /> Add / Reconnect Audio Files
            <input
              type="file"
              accept="audio/*,.flac,.wav,.mp3,.ogg,.m4a,.opus,.aac"
              multiple
              hidden
              onChange={(e) => {
                const list = Array.from(e.target.files ?? []);
                if (list.length) void importLocalAudioFiles(list);
                e.target.value = "";
              }}
            />
          </label>
          {browserPlayback.source === "tab-capture" ? (
            <button
              type="button"
              className="uz-btn sm danger"
              onClick={stopBrowserTabCapture}
            >
              <Square size={12} /> Stop Tab Capture
            </button>
          ) : (
            <button
              type="button"
              className="uz-btn sm"
              disabled={isDesktop || typeof navigator === "undefined" || !navigator.mediaDevices?.getDisplayMedia}
              title={
                isDesktop
                  ? "Use Chrome Exact-Tab Bridge under Devices & Routing in the Windows desktop app"
                  : "Capture another browser tab with verified local-audio suppression"
              }
              onClick={() => void startBrowserTabCapture()}
            >
              <Globe size={13} /> Capture Browser Tab
            </button>
          )}
          {localLibrary.length > 0 && (
            <button
              type="button"
              className="uz-btn sm danger"
              onClick={clearLocalLibrary}
            >
              <Trash2 size={12} /> Clear Library
            </button>
          )}
        </div>
      </div>

      {/* Now Playing Transport Strip */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Web Audio Playback Engine</span>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <span className={`uz-badge ${browserPlayback.limiterWorkletLoaded ? "safe" : "warn"}`}>
              <ShieldCheck size={11} />
              {browserPlayback.limiterActive
                ? "5 ms LIMITER ACTIVE"
                : browserPlayback.limiterWorkletLoaded
                  ? "5 ms LIMITER READY"
                  : "LIMITER STANDBY"}
            </span>
            <span className="uz-badge mono">
              {(browserPlayback.sampleRateHz / 1000).toFixed(1)} kHz
            </span>
          </div>
        </div>

        <div
          className="uz-well"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 14,
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 220, flex: 1 }}>
            {currentTrack?.artworkDataUrl ? (
              <img
                src={currentTrack.artworkDataUrl}
                alt={`${currentTrack.title} album art`}
                style={{ width: 48, height: 48, borderRadius: 6, objectFit: "cover" }}
              />
            ) : (
              <div
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 6,
                  background: "var(--bg-panel-alt)",
                  display: "grid",
                  placeItems: "center",
                  color: "var(--accent)",
                }}
              >
                <FileAudio size={22} />
              </div>
            )}
            <div style={{ minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 13.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                {browserPlayback.source === "tab-capture"
                  ? browserPlayback.tabCaptureLabel || "Captured Browser Tab"
                  : currentTrack?.title || "No track playing"}
              </div>
              <div style={{ fontSize: 12, color: "var(--text-secondary)" }}>
                {browserPlayback.source === "tab-capture"
                  ? "Tab audio routed through Web Audio EQ & 5 ms limiter (local playback suppressed)"
                  : currentTrack
                    ? `${currentTrack.artist} · ${currentTrack.album}`
                    : "Select local audio files above to audition your EQ in real time."}
              </div>
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <button
              type="button"
              className="uz-btn primary"
              disabled={browserPlayback.source !== "file"}
              onClick={() => void toggleLocalPlayPause()}
            >
              {browserPlayback.playing ? <Pause size={14} /> : <Play size={14} />}
              {browserPlayback.playing ? "Pause" : "Play"}
            </button>
            <button
              type="button"
              className="uz-btn"
              disabled={browserPlayback.source === "none"}
              onClick={stopLocalAudio}
            >
              <Square size={13} /> Stop
            </button>
          </div>
        </div>

        {browserPlayback.source === "file" && (
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span className="mono" style={{ fontSize: 11.5, minWidth: 42 }}>
              {fmtTime(browserPlayback.currentTimeSec)}
            </span>
            <input
              className="uz-range"
              type="range"
              aria-label="Track playback position"
              min={0}
              max={Math.max(1, browserPlayback.durationSec || 1)}
              step={0.25}
              style={{ flex: 1 }}
              value={Math.min(browserPlayback.currentTimeSec, browserPlayback.durationSec || 1)}
              onChange={(e) => seekLocalTrack(Number(e.target.value))}
            />
            <span className="mono" style={{ fontSize: 11.5, minWidth: 42, textAlign: "right" }}>
              {fmtTime(browserPlayback.durationSec)}
            </span>
          </div>
        )}

        {browserPlayback.lastError && (
          <div className="uz-well" style={{ borderColor: "var(--danger)", color: "var(--danger)", fontSize: 12 }}>
            {browserPlayback.lastError}
          </div>
        )}
      </section>

      {/* Persisted Local Library List (Zero Fictional Demo Tracks) */}
      <section className="uz-panel">
        <div className="uz-panel-header">
          <span className="uz-panel-title">Your Local Tracks ({localLibrary.length})</span>
          <span style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
            Re-selecting an offline track restores file access automatically without creating duplicates
          </span>
        </div>

        {localLibrary.length === 0 ? (
          <div className="uz-well" style={{ padding: 28, textAlign: "center", color: "var(--text-secondary)" }}>
            <div style={{ fontWeight: 700, marginBottom: 6 }}>No local audio files added yet</div>
            <div style={{ fontSize: 12 }}>
              Click <strong>Add / Reconnect Audio Files</strong> to load WAV, FLAC, MP3, OGG, or M4A tracks from your computer. Tags and cover artwork are read locally in your browser — nothing is uploaded.
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {localLibrary.map((track) => {
              const isCurrent = browserPlayback.currentTrackId === track.id;
              return (
                <div
                  key={track.id}
                  className="uz-well"
                  style={{
                    display: "grid",
                    gridTemplateColumns: "38px 1fr auto auto",
                    gap: 10,
                    alignItems: "center",
                    borderColor: isCurrent ? "var(--accent)" : undefined,
                  }}
                >
                  {track.artworkDataUrl ? (
                    <img
                      src={track.artworkDataUrl}
                      alt=""
                      style={{ width: 36, height: 36, borderRadius: 5, objectFit: "cover" }}
                    />
                  ) : (
                    <div
                      style={{
                        width: 36,
                        height: 36,
                        borderRadius: 5,
                        background: "var(--bg-panel-alt)",
                        display: "grid",
                        placeItems: "center",
                        color: "var(--text-muted)",
                      }}
                    >
                      <FileAudio size={16} />
                    </div>
                  )}

                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <strong style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                        {track.title}
                      </strong>
                      {track.needsReconnect && (
                        <span className="uz-badge warn">NEEDS RECONNECT</span>
                      )}
                      {isCurrent && browserPlayback.playing && (
                        <span className="uz-badge safe">PLAYING</span>
                      )}
                    </div>
                    <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                      {track.artist} · {track.album} · {fmtTime(track.durationSec)}
                    </div>
                  </div>

                  {track.needsReconnect ? (
                    <label className="uz-btn sm" style={{ cursor: "pointer" }}>
                      <RefreshCw size={12} /> Reconnect File
                      <input
                        type="file"
                        accept="audio/*,.flac,.wav,.mp3,.ogg,.m4a,.opus,.aac"
                        hidden
                        onChange={(e) => {
                          const list = Array.from(e.target.files ?? []);
                          if (list.length) void importLocalAudioFiles(list);
                          e.target.value = "";
                        }}
                      />
                    </label>
                  ) : (
                    <button
                      type="button"
                      className={`uz-btn sm ${isCurrent ? "primary" : ""}`}
                      onClick={() =>
                        isCurrent ? void toggleLocalPlayPause() : void playLocalTrack(track.id)
                      }
                    >
                      {isCurrent && browserPlayback.playing ? <Pause size={12} /> : <Play size={12} />}
                      {isCurrent && browserPlayback.playing ? "Pause" : "Play"}
                    </button>
                  )}

                  <button
                    type="button"
                    className="uz-btn sm danger"
                    aria-label={`Remove ${track.title}`}
                    onClick={() => removeLocalTrack(track.id)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
