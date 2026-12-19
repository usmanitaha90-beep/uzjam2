import React, { useState } from "react";
import { Check, Headphones, Monitor, Sparkles, Volume2 } from "lucide-react";
import { useUzjam } from "../state/useUzjamStore";
import type { ThemeId } from "../types/uzjam";

export const FirstRunWizard: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const {
    inventory,
    eqApoStatus,
    headphones,
    preferences,
    updatePreferences,
    switchDefaultOutput,
    connectEqApo,
    edgeStatus,
    launchEdgeCompanion,
  } = useUzjam();

  const [step, setStep] = useState(0);

  const finish = () => {
    updatePreferences({ firstRunCompleted: true });
    onClose();
  };

  return (
    <div className="uz-modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="first-run-wizard-title">
      <div className="uz-modal">
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <Sparkles size={18} color="var(--accent-bright)" />
            <strong id="first-run-wizard-title" style={{ fontSize: 16 }}>Welcome to UZjam 2.0</strong>
          </div>
          <span className="uz-badge accent">Step {step + 1} / 4</span>
        </div>

        {step === 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
              <Volume2 size={15} /> 1. Confirm Your Listening Output Device
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
              UZjam detected your Windows audio endpoints. Choose your primary DAC, headphones, or speakers (for example your Topping DX5 II or desktop monitors).
            </p>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 220, overflowY: "auto" }}>
              {(inventory?.outputDevices || []).map((d) => (
                <button
                  key={d.id}
                  className={`uz-btn ${d.isDefault ? "primary" : ""}`}
                  style={{ justifyContent: "space-between", height: 38 }}
                  onClick={() => void switchDefaultOutput(d.id)}
                >
                  <span>{d.name}</span>
                  <span className="mono" style={{ fontSize: 11 }}>
                    {d.isDefault ? "DEFAULT" : d.transport.toUpperCase()}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 1 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontWeight: 700 }}>2. System-Wide Windows Audio Integration</div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)", lineHeight: 1.5 }}>
              Live visualizers (VU, Spectrum, LUFS, Oscilloscope) automatically tap Windows audio with zero setup. For system-wide EQ across Chrome, Spotify, YouTube, and Games:
            </p>
            <div className="uz-well" style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                <strong>Equalizer APO Live Bridge</strong>
                <span className={`uz-badge ${eqApoStatus?.linked ? "safe" : eqApoStatus?.installed ? "accent" : "warn"}`}>
                  {eqApoStatus?.linked ? "CONNECTED" : eqApoStatus?.installed ? "DETECTED ON PC" : "NOT INSTALLED"}
                </span>
              </div>
              <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                {eqApoStatus?.installed
                  ? "Equalizer APO is installed on this PC. You can optionally connect UZjam now (automatically backs up config.txt first), or configure later under Devices & Routing."
                  : "You can route via Virtual Audio Cable -> Rust DSP or Chrome Exact-Tab Bridge under Devices & Routing."}
              </div>
              {eqApoStatus?.installed && !eqApoStatus.linked && (
                <button className="uz-btn primary" onClick={() => void connectEqApo()}>
                  Connect Equalizer APO Live Bridge
                </button>
              )}
            </div>
          </div>
        )}

        {step === 2 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
              <Headphones size={15} /> 3. Select Your Primary Headphones
            </div>
            <p style={{ margin: 0, fontSize: 12.5, color: "var(--text-secondary)" }}>
              Choose a headphone from your pre-configured collection (you can import AutoEQ or measured FR CSV/TXT files anytime).
            </p>
            <div className="uz-grid-2" style={{ gap: 6 }}>
              {headphones.map((h) => (
                <button
                  key={h.id}
                  className={`uz-btn ${preferences.activeHeadphoneId === h.id ? "primary" : ""}`}
                  style={{ justifyContent: "space-between" }}
                  onClick={() => updatePreferences({ activeHeadphoneId: h.id })}
                >
                  <span>
                    {h.brand} {h.model}
                  </span>
                  {preferences.activeHeadphoneId === h.id && <Check size={13} />}
                </button>
              ))}
            </div>
          </div>
        )}

        {step === 3 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontWeight: 700 }}>
              <Monitor size={15} /> 4. Studio Theme &amp; Corsair XENEON EDGE
            </div>
            <div className="uz-grid-3" style={{ gap: 6 }}>
              {(
                [
                  ["reference-studio", "Reference Studio"],
                  ["analog-heritage", "Analog Heritage"],
                  ["cyber", "Cyber RGB"],
                  ["minimal", "Minimal"],
                  ["light-studio", "Light Studio"],
                  ["oled-black", "OLED Black"],
                ] as [ThemeId, string][]
              ).map(([id, label]) => (
                <button
                  key={id}
                  className={`uz-btn ${preferences.theme === id ? "primary" : ""}`}
                  onClick={() => updatePreferences({ theme: id })}
                >
                  {label}
                </button>
              ))}
            </div>
            <div className="uz-well" style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div>
                <strong>Corsair XENEON EDGE (2560 × 720)</strong>
                <div style={{ fontSize: 11.5, color: "var(--text-secondary)" }}>
                  {edgeStatus.xeneonDetected
                    ? "Detected your 2560 × 720 XENEON EDGE display! Launch the dedicated touchscreen companion?"
                    : "Secondary display companion ready anytime from XENEON EDGE & Settings."}
                </div>
              </div>
              {edgeStatus.xeneonDetected && (
                <button className="uz-btn primary" onClick={() => void launchEdgeCompanion()}>
                  Launch EDGE
                </button>
              )}
            </div>
          </div>
        )}

        <div style={{ display: "flex", justifyContent: "space-between", paddingTop: 6 }}>
          <button type="button" className="uz-btn" onClick={finish}>
            Skip
          </button>
          <div style={{ display: "flex", gap: 8 }}>
            {step > 0 && (
              <button type="button" className="uz-btn" onClick={() => setStep((s) => s - 1)}>
                Back
              </button>
            )}
            {step < 3 ? (
              <button type="button" className="uz-btn primary" onClick={() => setStep((s) => s + 1)}>
                Next
              </button>
            ) : (
              <button type="button" className="uz-btn primary" onClick={finish}>
                Start Using UZjam 2.0
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
