import React from "react";

interface RadialGaugeProps {
  label: string;
  valueText: string;
  sublabel?: string;
  /** Normalized fill fraction from 0.0 to 1.0 */
  fraction: number;
  /** CSS color string for the active arc */
  color: string;
  size?: number;
  title?: string;
  onWheel?: (e: React.WheelEvent<HTMLDivElement>) => void;
}

/**
 * XENEON-inspired glowing circular arc telemetry ring (270-degree sweep).
 * Used for LUFS, True Peak (dBTP), Master Volume, and Headroom telemetry.
 */
export const RadialGauge: React.FC<RadialGaugeProps> = ({
  label,
  valueText,
  sublabel,
  fraction,
  color,
  size = 92,
  title,
  onWheel,
}) => {
  const clamped = Math.max(0, Math.min(1, Number.isFinite(fraction) ? fraction : 0));
  const r = 38;
  const circumference = 2 * Math.PI * r; // ~238.76
  const arcTotal = circumference * 0.75; // 270 deg sweep
  const activeLen = Math.max(4, arcTotal * clamped);

  return (
    <div
      title={title}
      onWheel={onWheel}
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        gap: 2,
        cursor: onWheel ? "ns-resize" : "default",
      }}
    >
      <div style={{ position: "relative", width: size, height: size }}>
        <svg viewBox="0 0 100 100" style={{ width: "100%", height: "100%", display: "block" }}>
          <g transform="rotate(135 50 50)">
            <circle
              cx={50}
              cy={50}
              r={r}
              fill="none"
              stroke="var(--ring-track)"
              strokeWidth={7.5}
              strokeDasharray={`${arcTotal.toFixed(1)} ${circumference.toFixed(1)}`}
              strokeLinecap="round"
            />
            <circle
              cx={50}
              cy={50}
              r={r}
              fill="none"
              stroke={color}
              strokeWidth={7.5}
              strokeDasharray={`${activeLen.toFixed(1)} ${circumference.toFixed(1)}`}
              strokeLinecap="round"
              style={{
                filter: `drop-shadow(0 0 5px ${color})`,
                transition: "stroke-dasharray 90ms linear",
              }}
            />
          </g>
        </svg>
        <div
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            pointerEvents: "none",
          }}
        >
          <span className="mono" style={{ fontSize: 13.5, fontWeight: 800, color: "var(--text-primary)" }}>
            {valueText}
          </span>
          <span
            className="mono"
            style={{
              fontSize: 9.5,
              fontWeight: 700,
              letterSpacing: "0.08em",
              color: "var(--text-muted)",
              textTransform: "uppercase",
              marginTop: 1,
            }}
          >
            {label}
          </span>
        </div>
      </div>
      {sublabel && (
        <span className="mono" style={{ fontSize: 10, color: "var(--text-secondary)" }}>
          {sublabel}
        </span>
      )}
    </div>
  );
};
