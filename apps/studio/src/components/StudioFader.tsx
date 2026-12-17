import React, { useRef } from "react";

interface StudioFaderProps {
  label: string;
  value: number;
  min?: number;
  max?: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}

export const StudioFader: React.FC<StudioFaderProps> = ({
  label,
  value,
  min = -15,
  max = 15,
  step = 0.5,
  disabled = false,
  onChange,
}) => {
  const trackRef = useRef<HTMLDivElement>(null);

  const updateFromClientY = (clientY: number) => {
    const el = trackRef.current;
    if (!el || disabled) return;
    const rect = el.getBoundingClientRect();
    const norm = 1 - (clientY - rect.top) / Math.max(1, rect.height);
    const raw = min + Math.min(1, Math.max(0, norm)) * (max - min);
    const snapped = Math.round(raw / step) * step;
    onChange(Math.min(max, Math.max(min, snapped)));
  };

  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    updateFromClientY(e.clientY);
  };

  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.buttons !== 1 || disabled) return;
    updateFromClientY(e.clientY);
  };

  const pct = ((value - min) / (max - min)) * 100;
  const zeroPct = ((0 - min) / (max - min)) * 100;
  const fillTop = 100 - Math.max(pct, zeroPct);
  const fillHeight = Math.abs(pct - zeroPct);

  return (
    <div className="uz-fader-col" style={{ opacity: disabled ? 0.5 : 1 }}>
      <span className="mono" style={{ fontSize: 10.5, color: value === 0 ? "var(--text-muted)" : "var(--accent-bright)" }}>
        {value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1)}
      </span>
      <div
        ref={trackRef}
        className="uz-fader-track"
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={`${label} graphic EQ band`}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={value}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onDoubleClick={() => !disabled && onChange(0)}
        onWheel={(e) => {
          if (disabled) return;
          e.preventDefault();
          const next = value + (e.deltaY < 0 ? step : -step);
          onChange(Math.min(max, Math.max(min, Math.round(next / step) * step)));
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          if (e.key === "ArrowUp") {
            e.preventDefault();
            onChange(Math.min(max, value + step));
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            onChange(Math.max(min, value - step));
          } else if (e.key === "0" || e.key === "Home") {
            e.preventDefault();
            onChange(0);
          }
        }}
      >
        <div className="uz-fader-rail">
          <div
            style={{
              position: "absolute",
              left: -5,
              right: -5,
              top: `${100 - zeroPct}%`,
              height: 1,
              background: "var(--border-strong)",
            }}
          />
          <div
            className="uz-fader-fill"
            style={{
              top: `${fillTop}%`,
              height: `${fillHeight}%`,
            }}
          />
        </div>
        <div className="uz-fader-thumb" style={{ top: `${100 - pct}%` }} />
      </div>
      <span className="mono" style={{ fontSize: 10.5, color: "var(--text-secondary)", fontWeight: 700 }}>
        {label}
      </span>
    </div>
  );
};
