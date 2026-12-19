import React, { useRef } from "react";

interface RotaryKnobProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  defaultValue?: number;
  size?: number;
  bipolar?: boolean;
  unit?: string;
  precision?: number;
  accentColor?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
}

const START_ANGLE = -135;
const END_ANGLE = 135;

function polarToCartesian(cx: number, cy: number, r: number, angleDeg: number) {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: cx + r * Math.cos(rad), y: cy + r * Math.sin(rad) };
}

function describeArc(cx: number, cy: number, r: number, startAngle: number, endAngle: number) {
  const start = polarToCartesian(cx, cy, r, endAngle);
  const end = polarToCartesian(cx, cy, r, startAngle);
  const largeArc = Math.abs(endAngle - startAngle) > 180 ? 1 : 0;
  const sweep = endAngle >= startAngle ? 0 : 1;
  return `M ${start.x.toFixed(2)} ${start.y.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweep} ${end.x.toFixed(2)} ${end.y.toFixed(2)}`;
}

export const RotaryKnob: React.FC<RotaryKnobProps> = ({
  label,
  value,
  min,
  max,
  step = 0.1,
  defaultValue = 0,
  size = 56,
  bipolar = false,
  unit = "",
  precision = 1,
  accentColor,
  disabled = false,
  onChange,
}) => {
  const dragRef = useRef<{ startY: number; startValue: number } | null>(null);

  const clampStep = (v: number) => {
    const clamped = Math.min(max, Math.max(min, v));
    return Math.round(clamped / step) * step;
  };

  const norm = Math.min(1, Math.max(0, (value - min) / Math.max(1e-9, max - min)));
  const angle = START_ANGLE + norm * (END_ANGLE - START_ANGLE);
  const zeroNorm = (0 - min) / Math.max(1e-9, max - min);
  const zeroAngle = START_ANGLE + Math.min(1, Math.max(0, zeroNorm)) * (END_ANGLE - START_ANGLE);

  const cx = size / 2;
  const cy = size / 2;
  const trackR = size * 0.42;
  const capR = size * 0.31;
  const ptrInner = polarToCartesian(cx, cy, capR * 0.32, angle);
  const ptrOuter = polarToCartesian(cx, cy, capR * 0.85, angle);

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { startY: e.clientY, startValue: value };
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!dragRef.current || disabled) return;
    const sensitivity = e.shiftKey ? 450 : 150;
    const dy = dragRef.current.startY - e.clientY;
    const delta = (dy / sensitivity) * (max - min);
    onChange(clampStep(dragRef.current.startValue + delta));
  };

  const onPointerUp = () => {
    dragRef.current = null;
  };

  const onWheel = (e: React.WheelEvent<SVGSVGElement>) => {
    if (disabled) return;
    e.preventDefault();
    const mult = e.shiftKey ? 1 : 4;
    const dir = e.deltaY < 0 ? 1 : -1;
    onChange(clampStep(value + dir * step * mult));
  };

  const onKeyDown = (e: React.KeyboardEvent<SVGSVGElement>) => {
    if (disabled) return;
    if (e.key === "ArrowUp" || e.key === "ArrowRight") {
      e.preventDefault();
      onChange(clampStep(value + step * (e.shiftKey ? 1 : 5)));
    } else if (e.key === "ArrowDown" || e.key === "ArrowLeft") {
      e.preventDefault();
      onChange(clampStep(value - step * (e.shiftKey ? 1 : 5)));
    } else if (e.key === "Home") {
      e.preventDefault();
      onChange(clampStep(defaultValue));
    }
  };

  const formatted =
    (bipolar && value > 0.0001 ? "+" : "") + value.toFixed(precision) + (unit ? ` ${unit}` : "");

  const arcStart = bipolar ? Math.min(zeroAngle, angle) : START_ANGLE;
  const arcEnd = bipolar ? Math.max(zeroAngle, angle) : angle;
  const hasArc = Math.abs(arcEnd - arcStart) > 0.8;

  return (
    <div className="uz-knob-wrap" style={{ opacity: disabled ? 0.45 : 1 }}>
      <svg
        className="uz-knob-svg"
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="slider"
        tabIndex={disabled ? -1 : 0}
        aria-label={label}
        aria-valuemin={min}
        aria-valuemax={max}
        aria-valuenow={Number(value.toFixed(precision))}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onWheel={onWheel}
        onKeyDown={onKeyDown}
        onDoubleClick={() => !disabled && onChange(clampStep(defaultValue))}
      >
        <defs>
          <radialGradient id={`knob-cap-${label.replace(/\W/g, "")}`} cx="35%" cy="30%" r="70%">
            <stop offset="0%" stopColor="rgba(255,255,255,0.16)" />
            <stop offset="100%" stopColor="rgba(0,0,0,0.45)" />
          </radialGradient>
        </defs>
        {/* Background track */}
        <path
          d={describeArc(cx, cy, trackR, START_ANGLE, END_ANGLE)}
          fill="none"
          stroke="var(--border-strong)"
          strokeWidth={3.2}
          strokeLinecap="round"
        />
        {/* Active arc */}
        {hasArc && (
          <path
            d={describeArc(cx, cy, trackR, arcStart, arcEnd)}
            fill="none"
            stroke={accentColor || "var(--accent)"}
            strokeWidth={3.4}
            strokeLinecap="round"
          />
        )}
        {/* Milled metallic dial body */}
        <circle
          cx={cx}
          cy={cy}
          r={capR}
          fill="var(--bg-elevated)"
          stroke="var(--border-strong)"
          strokeWidth={1.2}
        />
        <circle
          cx={cx}
          cy={cy}
          r={capR - 1}
          fill={`url(#knob-cap-${label.replace(/\W/g, "")})`}
        />
        {/* Illuminated pointer indicator */}
        <line
          x1={ptrInner.x}
          y1={ptrInner.y}
          x2={ptrOuter.x}
          y2={ptrOuter.y}
          stroke={accentColor || "var(--accent-bright)"}
          strokeWidth={2.2}
          strokeLinecap="round"
        />
      </svg>
      <span className="uz-knob-label">{label}</span>
      <span className="uz-knob-val">{formatted}</span>
    </div>
  );
};
