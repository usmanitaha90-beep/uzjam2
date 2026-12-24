import React, { useEffect, useRef } from "react";
import type { VisualizerConfig, VisualizerModeId, VisualizerSnapshot } from "../types/uzjam";

interface VisualizerCanvasProps {
  snapshot: VisualizerSnapshot;
  config: VisualizerConfig;
  modeOverride?: VisualizerModeId;
  height?: number;
  compact?: boolean;
  animationScale?: number; // 0..1.5 (for EDGE animation intensity)
}

interface ColorPalette {
  primary: string;
  secondary: string;
  peak: string;
  warm: string;
  danger: string;
  fillTop: string;
  fillBottom: string;
  needle: string;
  faceBg: string;
  faceText: string;
}

function getPalette(scheme: VisualizerConfig["colorScheme"]): ColorPalette {
  switch (scheme) {
    case "amber-warm":
      return {
        primary: "#f2a93b",
        secondary: "#e2763b",
        peak: "#ffe2a6",
        warm: "#f5c469",
        danger: "#ef4444",
        fillTop: "rgba(242, 169, 59, 0.45)",
        fillBottom: "rgba(242, 169, 59, 0.02)",
        needle: "#2a180a",
        faceBg: "#f2e1be",
        faceText: "#2e2012",
      };
    case "emerald-broadcast":
      return {
        primary: "#22c55e",
        secondary: "#eab308",
        peak: "#86efac",
        warm: "#facc15",
        danger: "#ef4444",
        fillTop: "rgba(34, 197, 94, 0.4)",
        fillBottom: "rgba(34, 197, 94, 0.02)",
        needle: "#dc2626",
        faceBg: "#121814",
        faceText: "#bbf7d0",
      };
    case "cyber-rgb":
      return {
        primary: "#00e5ff",
        secondary: "#ff2a85",
        peak: "#ffffff",
        warm: "#a855f7",
        danger: "#ff3864",
        fillTop: "rgba(0, 229, 255, 0.45)",
        fillBottom: "rgba(255, 42, 133, 0.04)",
        needle: "#ff2a85",
        faceBg: "#0a0d1a",
        faceText: "#9beeff",
      };
    case "monochrome":
      return {
        primary: "#e4e4e7",
        secondary: "#a1a1aa",
        peak: "#ffffff",
        warm: "#d4d4d8",
        danger: "#f87171",
        fillTop: "rgba(228, 228, 231, 0.32)",
        fillBottom: "rgba(228, 228, 231, 0.02)",
        needle: "#ffffff",
        faceBg: "#121214",
        faceText: "#d4d4d8",
      };
    case "studio-blue":
    default:
      return {
        primary: "#3b82f6",
        secondary: "#22d3ee",
        peak: "#93c5fd",
        warm: "#f59e0b",
        danger: "#ef4444",
        fillTop: "rgba(59, 130, 246, 0.45)",
        fillBottom: "rgba(34, 211, 238, 0.02)",
        needle: "#60a5fa",
        faceBg: "#0c1322",
        faceText: "#cbd5e1",
      };
  }
}

function clamp(v: number, min: number, max: number) {
  return Math.min(max, Math.max(min, v));
}

function dbToNorm(db: number, floor = -66, ceil = 0): number {
  return clamp((db - floor) / (ceil - floor), 0, 1);
}

function heatColor(norm: number, scheme: VisualizerConfig["colorScheme"]): string {
  const n = clamp(norm, 0, 1);
  if (scheme === "monochrome") {
    const g = Math.round(n * 245);
    return `rgb(${g},${g},${g})`;
  }
  if (scheme === "amber-warm") {
    const r = Math.round(clamp(n * 2.1, 0, 1) * 255);
    const g = Math.round(clamp((n - 0.25) * 1.5, 0, 1) * 200);
    const b = Math.round(clamp((n - 0.65) * 2.2, 0, 1) * 140);
    return `rgb(${r},${g},${b})`;
  }
  if (scheme === "cyber-rgb") {
    const r = Math.round(clamp((n - 0.35) * 1.7, 0, 1) * 255);
    const g = Math.round(Math.sin(n * Math.PI) * 220);
    const b = Math.round(clamp(1.2 - n * 0.9, 0.1, 1) * 255 * Math.min(1, n * 3));
    return `rgb(${r},${g},${b})`;
  }
  // Studio Blue -> Cyan -> Amber -> Red
  const r = Math.round(clamp((n - 0.52) * 2.2, 0, 1) * 255);
  const g = Math.round(clamp(n < 0.7 ? n * 1.45 : (1 - n) * 2.4 + 0.25, 0, 1) * 225);
  const b = Math.round(clamp(n < 0.55 ? n * 2.1 : (1 - n) * 1.6, 0, 1) * 255);
  return `rgb(${r},${g},${b})`;
}

export const VisualizerCanvas: React.FC<VisualizerCanvasProps> = ({
  snapshot,
  config,
  modeOverride,
  height = 240,
  compact = false,
  animationScale = 1,
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const waterfallRef = useRef<HTMLCanvasElement | null>(null);
  const snapshotRef = useRef(snapshot);
  const configRef = useRef(config);
  const modeRef = useRef(modeOverride ?? config.mode);
  const animScaleRef = useRef(animationScale);

  snapshotRef.current = snapshot;
  configRef.current = config;
  modeRef.current = modeOverride ?? config.mode;
  animScaleRef.current = animationScale;

  // Persistent visual smoothing & ballistic state (no React re-renders per frame!)
  const stateRef = useRef({
    vuNeedle: [-20, -20] as [number, number],
    peakSmooth: [-90, -90] as [number, number],
    peakHoldVal: [-90, -90] as [number, number],
    peakHoldTs: [0, 0] as [number, number],
    specSmooth: new Float32Array(128).fill(-100),
    specPeak: new Float32Array(128).fill(-100),
    waveformHistoryL: new Float32Array(180).fill(0),
    waveformHistoryR: new Float32Array(180).fill(0),
    waveformIdx: 0,
    phaseSmooth: 1,
    ambientPhase: 0,
  });

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) return;

    let rafId = 0;
    let lastDraw = 0;
    let paintCurrentFrame: ((now: number, force?: boolean) => void) | null = null;

    const resize = () => {
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const rect = parent.getBoundingClientRect();
      const w = Math.max(120, Math.floor(rect.width || parent.clientWidth));
      const h = Math.max(80, Math.floor(height));
      const targetW = Math.floor(w * dpr);
      const targetH = Math.floor(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
        lastDraw = 0;
        if (paintCurrentFrame) {
          paintCurrentFrame(performance.now(), true);
        }
      }
    };
    resize();
    const ro = new ResizeObserver(resize);
    if (canvas.parentElement) ro.observe(canvas.parentElement);
    window.addEventListener("resize", resize);

    const drawBackground = (w: number, h: number, bg: VisualizerConfig["background"]) => {
      if (bg === "matte-black") {
        ctx.fillStyle = "#040507";
        ctx.fillRect(0, 0, w, h);
      } else if (bg === "brushed-metal") {
        const g = ctx.createLinearGradient(0, 0, 0, h);
        g.addColorStop(0, "#1c2028");
        g.addColorStop(0.5, "#12151b");
        g.addColorStop(1, "#0b0d11");
        ctx.fillStyle = g;
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.fillStyle = "#080a0f";
        ctx.fillRect(0, 0, w, h);
        if (bg === "dark-grid") {
          ctx.strokeStyle = "rgba(255,255,255,0.045)";
          ctx.lineWidth = 1;
          ctx.beginPath();
          const cols = compact ? 6 : 10;
          const rows = compact ? 4 : 6;
          for (let i = 1; i < cols; i++) {
            const x = (w / cols) * i;
            ctx.moveTo(x, 0);
            ctx.lineTo(x, h);
          }
          for (let j = 1; j < rows; j++) {
            const y = (h / rows) * j;
            ctx.moveTo(0, y);
            ctx.lineTo(w, y);
          }
          ctx.stroke();
        }
      }
    };

    const drawAnalogMeterFace = (
      x: number,
      y: number,
      w: number,
      h: number,
      vuDb: number,
      peakDb: number,
      label: string,
      style: "classic" | "dual" | "vintage",
      palette: ColorPalette,
    ) => {
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 8);
      ctx.clip();

      // Backlit glass face (warm glowing incandescent amber parchment for classic analog VU)
      if (style === "vintage") {
        const grad = ctx.createRadialGradient(
          x + w * 0.5,
          y + h * 0.92,
          w * 0.06,
          x + w * 0.5,
          y + h * 0.5,
          w * 0.78,
        );
        grad.addColorStop(0, palette.primary === "#f2a93b" ? "#5a3912" : "#123862");
        grad.addColorStop(0.6, palette.primary === "#f2a93b" ? "#26180a" : "#091c34");
        grad.addColorStop(1, "#080605");
        ctx.fillStyle = grad;
      } else if (style === "classic") {
        const grad = ctx.createRadialGradient(
          x + w * 0.5,
          y + h * 0.96,
          w * 0.08,
          x + w * 0.5,
          y + h * 0.48,
          w * 0.85,
        );
        grad.addColorStop(0, "#fce5ae");
        grad.addColorStop(0.52, "#e4b45c");
        grad.addColorStop(1, "#9b6a24");
        ctx.fillStyle = grad;
      } else {
        const grad = ctx.createLinearGradient(x, y, x, y + h);
        grad.addColorStop(0, "#1a1714");
        grad.addColorStop(1, "#0b0908");
        ctx.fillStyle = grad;
      }
      ctx.fillRect(x, y, w, h);

      // Subtle top glass reflection sheen & deep recessed bezel
      if (style === "classic") {
        const glassSheen = ctx.createLinearGradient(x, y, x, y + h * 0.35);
        glassSheen.addColorStop(0, "rgba(255,250,235,0.22)");
        glassSheen.addColorStop(1, "rgba(255,250,235,0)");
        ctx.fillStyle = glassSheen;
        ctx.fillRect(x, y, w, h * 0.35);
      }

      ctx.strokeStyle = style === "classic" ? "rgba(38,22,8,0.58)" : "rgba(255,224,178,0.16)";
      ctx.lineWidth = 2.5;
      ctx.strokeRect(x + 1, y + 1, w - 2, h - 2);

      const isTight = h < 135 || w < 195;
      const topPad = isTight ? 20 : 26;
      const botPad = isTight ? 5 : 8;
      const availH = Math.max(44, h - topPad - botPad);
      const pivotX = x + w * 0.5;
      // Wide, authentic Simpson/McIntosh 97° sweep; radius fits BOTH width and height cleanly
      const minAng = -Math.PI * 0.77;
      const maxAng = -Math.PI * 0.23;
      const radius = Math.min(w * 0.58, availH * 0.96);
      const arcTopY = y + topPad + (availH - radius * 0.94) * 0.5;
      const pivotY = arcTopY + radius * 0.94;
      const vuMarks = isTight ? [-20, -10, -5, 0, 3] : [-20, -10, -7, -5, -3, 0, 3];

      // Authentic IEC 60268-17 quasi-voltage VU ballistics scale so -7..+3 has generous spacing
      const mapVuToAngle = (val: number) => {
        const clamped = clamp(val, -24, 3.5);
        const linDb = (clamped - -24) / (3.5 - -24);
        const vMin = Math.pow(10, -24 / 20);
        const vMax = Math.pow(10, 3.5 / 20);
        const linVolt = (Math.pow(10, clamped / 20) - vMin) / (vMax - vMin);
        const t = clamp(linDb * 0.45 + linVolt * 0.55, 0, 1);
        return minAng + t * (maxAng - minAng);
      };

      // Scale arc (normal & red overload zone)
      const zeroAng = mapVuToAngle(0);
      ctx.lineWidth = style === "vintage" ? 3 : 2.2;
      ctx.strokeStyle = style === "classic" ? "#2d2011" : style === "vintage" ? "#7dd3fc" : "#94a3b8";
      ctx.beginPath();
      ctx.arc(pivotX, pivotY, radius * 0.89, minAng, zeroAng);
      ctx.stroke();

      ctx.strokeStyle = "#b91c1c";
      ctx.lineWidth = isTight ? 2.8 : 3.5;
      ctx.beginPath();
      ctx.arc(pivotX, pivotY, radius * 0.89, zeroAng, maxAng);
      ctx.stroke();

      // Tick marks & cleanly spaced numeric labels (zero crowding or text overlap)
      const tickFontPx = isTight ? 8.5 : Math.max(9.5, Math.min(11.5, Math.floor(radius * 0.095)));
      ctx.font = `700 ${tickFontPx}px Consolas, monospace`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      for (const mark of vuMarks) {
        const ang = mapVuToAngle(mark);
        const cos = Math.cos(ang);
        const sin = Math.sin(ang);
        const rIn = radius * 0.82;
        const rOut = radius * 0.93;
        ctx.strokeStyle = mark > 0 ? "#b91c1c" : style === "classic" ? "#3b2a16" : "#cbd5e1";
        ctx.lineWidth = mark === 0 ? 2 : 1.2;
        ctx.beginPath();
        ctx.moveTo(pivotX + cos * rIn, pivotY + sin * rIn);
        ctx.lineTo(pivotX + cos * rOut, pivotY + sin * rOut);
        ctx.stroke();

        const rTxt = radius * (isTight ? 0.67 : 0.70);
        ctx.fillStyle = mark > 0 ? "#b91c1c" : style === "classic" ? "#2e2012" : "#e2e8f0";
        ctx.fillText(mark > 0 ? `+${mark}` : `${mark}`, pivotX + cos * rTxt, pivotY + sin * rTxt);
      }

      // Top-left channel label + top-right digital peak readout (beside LED) — mathematically disjoint from arc
      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.fillStyle = style === "classic" ? "#3b2712" : palette.primary;
      ctx.font = `800 ${isTight ? 9.5 : 10.5}px "Segoe UI", sans-serif`;
      ctx.fillText(isTight ? (label.startsWith("L") ? "VU · L" : "VU · R") : label, x + 8, y + 6);

      if (!isTight) {
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillStyle = style === "classic" ? "#4e361c" : "rgba(255,255,255,0.68)";
        ctx.font = `700 9.5px Consolas, monospace`;
        ctx.fillText(
          `${peakDb > -90 ? peakDb.toFixed(1) : "−∞"} dB`,
          x + w - 26,
          y + 6.5,
        );

        // Classic subtle embossed "VU" stamp centered safely in the open belly between ticks and pivot
        if (radius >= 88) {
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          ctx.fillStyle = style === "classic" ? "rgba(62,40,18,0.45)" : "rgba(255,255,255,0.34)";
          ctx.font = `800 ${Math.max(10, Math.min(13, Math.floor(radius * 0.11)))}px "Segoe UI", sans-serif`;
          ctx.fillText("VU", pivotX, pivotY - radius * 0.34);
        }
      }

      // Peak LED indicator
      const isOver = peakDb > -1.0;
      ctx.beginPath();
      ctx.arc(x + w - 13, y + 12, isTight ? 3.8 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = isOver ? "#ef4444" : "rgba(120,30,30,0.35)";
      ctx.fill();
      if (isOver) {
        ctx.shadowColor = "#ef4444";
        ctx.shadowBlur = 10;
        ctx.fill();
        ctx.shadowBlur = 0;
      }

      // Needle with shadow
      const nAng = mapVuToAngle(vuDb);
      const tipX = pivotX + Math.cos(nAng) * (radius * 0.94);
      const tipY = pivotY + Math.sin(nAng) * (radius * 0.94);

      ctx.strokeStyle = "rgba(0,0,0,0.28)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(pivotX + 2, pivotY + 2);
      ctx.lineTo(tipX + 2, tipY + 2);
      ctx.stroke();

      ctx.strokeStyle = style === "classic" ? "#1e120a" : style === "vintage" ? "#ff4d4d" : palette.primary;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(pivotX, pivotY);
      ctx.lineTo(tipX, tipY);
      ctx.stroke();

      // Pivot cap (scales proportionally with meter radius)
      const capR = Math.max(8, Math.min(14, radius * 0.12));
      ctx.fillStyle = "#181a20";
      ctx.beginPath();
      ctx.arc(pivotX, pivotY, capR, 0, Math.PI * 2);
      ctx.fill();

      ctx.restore();
    };

    const drawFrame = (now: number, force = false) => {
      if (document.hidden && !force) return; // Zero CPU rendering when minimized/hidden

      const cfg = configRef.current;
      const minInterval = 1000 / (cfg.refreshRate || 60);
      if (!force && now - lastDraw < minInterval - 1) return;
      const dt = Math.min(0.1, Math.max(0.008, (now - lastDraw) / 1000));
      lastDraw = now;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const w = canvas.width / dpr;
      const h = canvas.height / dpr;
      const snap = snapshotRef.current;
      const mode = modeRef.current;
      const palette = getPalette(cfg.colorScheme);
      const st = stateRef.current;
      const speed = clamp(cfg.animationSpeed * animScaleRef.current, 0.05, 2.5);
      const sens = cfg.sensitivityDb || 0;

      // Update smooth ballistics
      const atkRate = 1 - Math.exp(-dt / Math.max(0.004, (cfg.attackMs / 1000) / speed));
      const relRate = 1 - Math.exp(-dt / Math.max(0.02, (cfg.releaseMs / 1000) / speed));

      for (let ch = 0; ch < 2; ch++) {
        const targetVu = snap.available ? snap.vuDb[ch] + sens : -24;
        const vuAlpha = targetVu > st.vuNeedle[ch] ? clamp(dt * 12 * speed, 0.05, 0.65) : clamp(dt * 6 * speed, 0.04, 0.45);
        st.vuNeedle[ch] += (targetVu - st.vuNeedle[ch]) * vuAlpha;

        const targetPk = snap.available ? snap.peakDbfs[ch] + sens : -100;
        const pkAlpha = targetPk > st.peakSmooth[ch] ? atkRate : relRate;
        st.peakSmooth[ch] += (targetPk - st.peakSmooth[ch]) * pkAlpha;

        if (!cfg.peakHold || targetPk >= st.peakHoldVal[ch] || now - st.peakHoldTs[ch] > cfg.peakHoldMs) {
          if (targetPk >= st.peakHoldVal[ch]) {
            st.peakHoldVal[ch] = targetPk;
            st.peakHoldTs[ch] = now;
          } else {
            st.peakHoldVal[ch] = Math.max(-100, st.peakHoldVal[ch] - dt * 28);
          }
        }
      }

      const specSmoothing = clamp(cfg.smoothing, 0, 0.93);
      const bins = snap.spectrumDbfs.length || 128;
      for (let i = 0; i < 128; i++) {
        const srcIdx = Math.min(bins - 1, Math.floor((i / 128) * bins));
        const target = snap.available ? (snap.spectrumDbfs[srcIdx] ?? -120) + sens : -120;
        if (target > st.specSmooth[i]) {
          st.specSmooth[i] += (target - st.specSmooth[i]) * (1 - specSmoothing * 0.55);
        } else {
          st.specSmooth[i] += (target - st.specSmooth[i]) * (1 - specSmoothing);
        }
        if (st.specSmooth[i] > st.specPeak[i]) {
          st.specPeak[i] = st.specSmooth[i];
        } else {
          st.specPeak[i] = Math.max(-120, st.specPeak[i] - dt * 16 * speed);
        }
      }

      st.phaseSmooth += ((snap.available ? snap.phaseCorrelation : 1) - st.phaseSmooth) * 0.2;
      st.waveformHistoryL[st.waveformIdx] = snap.available ? dbToNorm(snap.rmsDbfs[0] + sens, -60, 0) : 0;
      st.waveformHistoryR[st.waveformIdx] = snap.available ? dbToNorm(snap.rmsDbfs[1] + sens, -60, 0) : 0;
      st.waveformIdx = (st.waveformIdx + 1) % st.waveformHistoryL.length;
      st.ambientPhase += dt * 0.9 * speed;

      // Determine visible spectrum slice for frequency range zoom
      let startBin = 0;
      let endBin = 128;
      if (cfg.freqRange === "sub") {
        startBin = 0;
        endBin = 56;
      } else if (cfg.freqRange === "mid") {
        startBin = 36;
        endBin = 104;
      } else if (cfg.freqRange === "high") {
        startBin = 72;
        endBin = 128;
      }

      ctx.save();
      ctx.scale(dpr, dpr);
      drawBackground(w, h, cfg.background);

      if (mode === "classic-vu" || mode === "dual-mono-vu" || mode === "vintage-amp") {
        const pad = compact ? 6 : 10;
        const gap = compact ? 8 : 10;
        const style = mode === "classic-vu" ? "classic" : mode === "vintage-amp" ? "vintage" : "dual";
        // Auto-stack L/R vertically when the container is narrow/square so every VU keeps a lush wide studio aspect ratio
        if (w < h * 1.35) {
          const mw = w - pad * 2;
          const mh = (h - pad * 2 - gap) / 2;
          drawAnalogMeterFace(pad, pad, mw, mh, st.vuNeedle[0], st.peakSmooth[0], "LEFT CH", style, palette);
          drawAnalogMeterFace(pad, pad + mh + gap, mw, mh, st.vuNeedle[1], st.peakSmooth[1], "RIGHT CH", style, palette);
        } else {
          const mw = (w - pad * 2 - gap) / 2;
          const mh = h - pad * 2;
          drawAnalogMeterFace(pad, pad, mw, mh, st.vuNeedle[0], st.peakSmooth[0], "LEFT CH", style, palette);
          drawAnalogMeterFace(pad + mw + gap, pad, mw, mh, st.vuNeedle[1], st.peakSmooth[1], "RIGHT CH", style, palette);
        }
      } else if (mode === "digital-peak") {
        const pad = 16;
        const barH = Math.max(24, (h - pad * 2 - 34) / 2);
        const segs = 48;
        const labels = ["L", "R"];
        for (let ch = 0; ch < 2; ch++) {
          const y = pad + ch * (barH + 16);
          ctx.fillStyle = "#94a3b8";
          ctx.font = "700 12px Consolas, monospace";
          ctx.fillText(labels[ch], pad, y + barH * 0.6);
          const bx = pad + 26;
          const bw = w - bx - 78;
          const norm = dbToNorm(st.peakSmooth[ch], -60, 0);
          const holdNorm = dbToNorm(st.peakHoldVal[ch], -60, 0);
          const lit = Math.round(norm * segs);
          const holdSeg = Math.round(holdNorm * segs);
          const segW = bw / segs;
          for (let s = 0; s < segs; s++) {
            const ratio = s / segs;
            const col = ratio > 0.9 ? palette.danger : ratio > 0.72 ? palette.warm : palette.primary;
            const active = s < lit || (cfg.peakHold && s === holdSeg && holdSeg > 0);
            ctx.fillStyle = active ? col : "rgba(255,255,255,0.06)";
            ctx.fillRect(bx + s * segW + 1, y, Math.max(2, segW - 2.5), barH);
          }
          ctx.fillStyle = st.peakHoldVal[ch] > -0.5 ? palette.danger : "#e2e8f0";
          ctx.font = "700 12px Consolas, monospace";
          ctx.textAlign = "right";
          const txt = st.peakSmooth[ch] > -85 ? `${st.peakSmooth[ch].toFixed(1)} dB` : "−∞ dB";
          ctx.fillText(txt, w - pad, y + barH * 0.62);
          ctx.textAlign = "left";
        }
        // dB ruler
        ctx.fillStyle = "rgba(255,255,255,0.4)";
        ctx.font = "600 10px Consolas, monospace";
        const bx = pad + 26;
        const bw = w - bx - 78;
        for (const db of [-60, -48, -36, -24, -18, -12, -6, -3, 0]) {
          const x = bx + dbToNorm(db, -60, 0) * bw;
          ctx.fillText(`${db}`, x - 6, h - 6);
        }
      } else if (mode === "led-spectrum") {
        const bands = compact ? 24 : 36;
        const padX = 12;
        const padY = 14;
        const plotW = w - padX * 2;
        const plotH = h - padY * 2 - 14;
        const rows = compact ? 14 : 20;
        const colW = plotW / bands;
        const rowH = plotH / rows;

        for (let b = 0; b < bands; b++) {
          const idx0 = startBin + Math.floor((b / bands) * (endBin - startBin));
          const idx1 = Math.max(idx0 + 1, startBin + Math.floor(((b + 1) / bands) * (endBin - startBin)));
          let maxVal = -120;
          let maxPk = -120;
          for (let k = idx0; k < idx1 && k < 128; k++) {
            if (st.specSmooth[k] > maxVal) maxVal = st.specSmooth[k];
            if (st.specPeak[k] > maxPk) maxPk = st.specPeak[k];
          }
          const litRows = Math.round(dbToNorm(maxVal, -78, -2) * rows);
          const pkRow = Math.round(dbToNorm(maxPk, -78, -2) * rows);
          const x = padX + b * colW + 1.5;
          for (let r = 0; r < rows; r++) {
            const y = padY + plotH - (r + 1) * rowH;
            const frac = r / rows;
            const col = frac > 0.84 ? palette.danger : frac > 0.62 ? palette.warm : palette.primary;
            const isPeakCap = cfg.peakHold && r === pkRow - 1 && pkRow > 0;
            ctx.fillStyle = r < litRows || isPeakCap ? (isPeakCap ? palette.peak : col) : "rgba(255,255,255,0.05)";
            ctx.fillRect(x, y + 1, Math.max(2, colW - 3), Math.max(2, rowH - 2.5));
          }
        }
        drawFreqLabels(ctx, padX, h - 4, plotW, cfg.freqRange);
      } else if (mode === "pro-spectrum") {
        const padX = 14;
        const padTop = 12;
        const padBot = 20;
        const plotW = w - padX * 2;
        const plotH = h - padTop - padBot;
        const count = endBin - startBin;

        // Peak envelope line
        if (cfg.peakHold) {
          ctx.beginPath();
          for (let i = 0; i < count; i++) {
            const x = padX + (i / (count - 1)) * plotW;
            const y = padTop + (1 - dbToNorm(st.specPeak[startBin + i], -84, 0)) * plotH;
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = "rgba(255,255,255,0.22)";
          ctx.lineWidth = 1;
          ctx.stroke();
        }

        // Main smooth curve + gradient fill
        ctx.beginPath();
        for (let i = 0; i < count; i++) {
          const x = padX + (i / (count - 1)) * plotW;
          const y = padTop + (1 - dbToNorm(st.specSmooth[startBin + i], -84, 0)) * plotH;
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 2;
        ctx.stroke();

        ctx.lineTo(padX + plotW, padTop + plotH);
        ctx.lineTo(padX, padTop + plotH);
        ctx.closePath();
        const grad = ctx.createLinearGradient(0, padTop, 0, padTop + plotH);
        grad.addColorStop(0, palette.fillTop);
        grad.addColorStop(1, palette.fillBottom);
        ctx.fillStyle = grad;
        ctx.fill();

        drawFreqLabels(ctx, padX, h - 5, plotW, cfg.freqRange);
      } else if (mode === "oscilloscope") {
        // Center graticule
        ctx.strokeStyle = "rgba(255,255,255,0.1)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, h / 2);
        ctx.lineTo(w, h / 2);
        ctx.stroke();

        const gain = Math.pow(10, sens / 20);
        const drawTrace = (samples: number[], color: string, widthPx: number) => {
          const n = samples.length || 1;
          ctx.beginPath();
          for (let i = 0; i < n; i++) {
            const x = (i / Math.max(1, n - 1)) * w;
            const y = h * 0.5 - clamp((samples[i] ?? 0) * gain, -1.1, 1.1) * (h * 0.42);
            if (i === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = color;
          ctx.lineWidth = widthPx;
          ctx.stroke();
        };
        drawTrace(snap.waveformRight, palette.secondary, 1.5);
        drawTrace(snap.waveformLeft, palette.primary, 2.2);
      } else if (mode === "waterfall") {
        const wf = waterfallRef.current ?? document.createElement("canvas");
        waterfallRef.current = wf;
        const ww = Math.max(128, Math.floor(w));
        const wh = Math.max(64, Math.floor(h - 18));
        if (wf.width !== ww || wf.height !== wh) {
          wf.width = ww;
          wf.height = wh;
        }
        const wctx = wf.getContext("2d");
        if (wctx) {
          // Scroll down 2 px
          wctx.drawImage(wf, 0, 0, ww, wh - 2, 0, 2, ww, wh - 2);
          const count = endBin - startBin;
          const colW = ww / count;
          for (let i = 0; i < count; i++) {
            const norm = dbToNorm(st.specSmooth[startBin + i], -84, -4);
            wctx.fillStyle = heatColor(norm, cfg.colorScheme);
            wctx.fillRect(Math.floor(i * colW), 0, Math.ceil(colW) + 1, 2);
          }
          ctx.drawImage(wf, 0, 0, w, h - 18);
        }
        drawFreqLabels(ctx, 10, h - 4, w - 20, cfg.freqRange);
      } else if (mode === "circular") {
        const cx = w / 2;
        const cy = h / 2;
        const baseR = Math.min(w, h) * 0.24;
        const maxR = Math.min(w, h) * 0.46;
        const bars = 96;
        const bassEnergy = dbToNorm(st.specSmooth[6], -78, -6);

        // Subtle inner bass pulse ring
        ctx.beginPath();
        ctx.arc(cx, cy, baseR * (0.92 + bassEnergy * 0.14), 0, Math.PI * 2);
        ctx.strokeStyle = palette.fillTop;
        ctx.lineWidth = 3;
        ctx.stroke();

        for (let i = 0; i < bars; i++) {
          const ang = (i / bars) * Math.PI * 2 - Math.PI / 2;
          const bin = Math.min(127, Math.floor((i / bars) * 116));
          const mag = dbToNorm(st.specSmooth[bin], -80, -4);
          const r1 = baseR;
          const r2 = baseR + mag * (maxR - baseR);
          ctx.strokeStyle = mag > 0.72 ? palette.secondary : palette.primary;
          ctx.lineWidth = Math.max(1.8, (Math.PI * 2 * baseR) / bars * 0.55);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(ang) * r1, cy + Math.sin(ang) * r1);
          ctx.lineTo(cx + Math.cos(ang) * r2, cy + Math.sin(ang) * r2);
          ctx.stroke();
        }
        ctx.fillStyle = "rgba(255,255,255,0.65)";
        ctx.font = "700 11px Consolas, monospace";
        ctx.textAlign = "center";
        ctx.fillText(
          snap.available ? `${snap.lufsMomentary.toFixed(1)} LUFS` : "IDLE",
          cx,
          cy + 4,
        );
        ctx.textAlign = "left";
      } else if (mode === "phase-correlation") {
        const pad = 24;
        const barW = w - pad * 2;
        const barY = h * 0.42;
        const barH = 26;

        // Correlation bar (-1 .. 0 .. +1)
        const grad = ctx.createLinearGradient(pad, 0, pad + barW, 0);
        grad.addColorStop(0, "#ef4444");
        grad.addColorStop(0.5, "#f59e0b");
        grad.addColorStop(1, "#22c55e");
        ctx.fillStyle = "rgba(255,255,255,0.06)";
        ctx.fillRect(pad, barY, barW, barH);
        ctx.strokeStyle = "rgba(255,255,255,0.16)";
        ctx.strokeRect(pad, barY, barW, barH);

        const midX = pad + barW * 0.5;
        const valX = pad + ((clamp(st.phaseSmooth, -1, 1) + 1) / 2) * barW;
        ctx.fillStyle = grad;
        ctx.fillRect(Math.min(midX, valX), barY + 3, Math.abs(valX - midX), barH - 6);

        // Pointer marker
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(valX - 2, barY - 4, 4, barH + 8);

        ctx.fillStyle = "#cbd5e1";
        ctx.font = "700 11px Consolas, monospace";
        ctx.fillText("-1.0 OUT OF PHASE", pad, barY - 10);
        ctx.textAlign = "center";
        ctx.fillText("0.0 WIDE", midX, barY - 10);
        ctx.fillStyle = st.phaseSmooth < 0 ? "#ef4444" : "#22c55e";
        ctx.font = "700 15px Consolas, monospace";
        ctx.fillText(`CORRELATION ${st.phaseSmooth >= 0 ? "+" : ""}${st.phaseSmooth.toFixed(2)}`, midX, h * 0.78);
        ctx.textAlign = "right";
        ctx.fillStyle = "#cbd5e1";
        ctx.font = "700 11px Consolas, monospace";
        ctx.fillText("+1.0 MONO / IN PHASE", pad + barW, barY - 10);
        ctx.textAlign = "left";
      } else if (mode === "lissajous") {
        const cx = w / 2;
        const cy = h / 2;
        const r = Math.min(w, h) * 0.43;

        // M/S rotated crosshairs
        ctx.strokeStyle = "rgba(255,255,255,0.1)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, Math.PI * 2);
        ctx.moveTo(cx - r, cy);
        ctx.lineTo(cx + r, cy);
        ctx.moveTo(cx, cy - r);
        ctx.lineTo(cx, cy + r);
        ctx.moveTo(cx - r * 0.707, cy - r * 0.707);
        ctx.lineTo(cx + r * 0.707, cy + r * 0.707);
        ctx.moveTo(cx + r * 0.707, cy - r * 0.707);
        ctx.lineTo(cx - r * 0.707, cy + r * 0.707);
        ctx.stroke();

        const gain = Math.pow(10, sens / 20) * 1.15;
        const n = Math.min(snap.waveformLeft.length, snap.waveformRight.length);
        ctx.beginPath();
        for (let i = 0; i < n; i++) {
          const l = (snap.waveformLeft[i] ?? 0) * gain;
          const rv = (snap.waveformRight[i] ?? 0) * gain;
          // Standard 45° stereo vectorscope: X = (R - L)/sqrt(2), Y = (L + R)/sqrt(2)
          const px = cx + clamp((rv - l) * 0.707, -1, 1) * r;
          const py = cy - clamp((l + rv) * 0.707, -1, 1) * r;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = palette.primary;
        ctx.lineWidth = 1.6;
        ctx.stroke();

        ctx.fillStyle = "rgba(255,255,255,0.45)";
        ctx.font = "700 10px Consolas, monospace";
        ctx.fillText("L", cx - r * 0.78, cy - r * 0.72);
        ctx.fillText("R", cx + r * 0.72, cy - r * 0.72);
        ctx.fillText("M", cx + 4, cy - r + 12);
      } else if (mode === "waveform") {
        const len = st.waveformHistoryL.length;
        const midL = h * 0.28;
        const midR = h * 0.72;
        const amp = h * 0.21;
        const stepX = w / len;
        const drawEnv = (arr: Float32Array, midY: number, col: string, lbl: string) => {
          ctx.fillStyle = col;
          for (let i = 0; i < len; i++) {
            const idx = (st.waveformIdx + i) % len;
            const v = arr[idx] * amp;
            ctx.fillRect(i * stepX, midY - v, Math.max(1.5, stepX - 0.5), Math.max(1.5, v * 2));
          }
          ctx.fillStyle = "rgba(255,255,255,0.5)";
          ctx.font = "700 10px Consolas, monospace";
          ctx.fillText(lbl, 8, midY - amp + 10);
        };
        drawEnv(st.waveformHistoryL, midL, palette.primary, "LEFT ENVELOPE");
        drawEnv(st.waveformHistoryR, midR, palette.secondary, "RIGHT ENVELOPE");
      } else if (mode === "loudness") {
        const pad = 18;
        const cols = [
          { label: "MOMENTARY (400 ms)", val: snap.lufsMomentary },
          { label: "SHORT-TERM (3 s)", val: snap.lufsShortTerm },
          { label: "INTEGRATED", val: snap.lufsIntegrated },
        ];
        const colW = (w - pad * 4) / 3;
        const barH = Math.max(54, h - 92);
        cols.forEach((c, idx) => {
          const x = pad + idx * (colW + pad);
          const norm = dbToNorm(c.val, -60, -4);
          ctx.fillStyle = "rgba(255,255,255,0.06)";
          ctx.fillRect(x, 26, colW, barH);
          const fillH = norm * barH;
          const grad = ctx.createLinearGradient(0, 26 + barH, 0, 26);
          grad.addColorStop(0, palette.primary);
          grad.addColorStop(0.75, palette.warm);
          grad.addColorStop(1, palette.danger);
          ctx.fillStyle = grad;
          ctx.fillRect(x + 2, 26 + barH - fillH, colW - 4, fillH);

          // -14 LUFS target line (streaming reference)
          const refY = 26 + (1 - dbToNorm(-14, -60, -4)) * barH;
          ctx.strokeStyle = "rgba(255,255,255,0.55)";
          ctx.setLineDash([3, 3]);
          ctx.beginPath();
          ctx.moveTo(x, refY);
          ctx.lineTo(x + colW, refY);
          ctx.stroke();
          ctx.setLineDash([]);

          ctx.fillStyle = "#94a3b8";
          ctx.font = "700 10px Consolas, monospace";
          ctx.textAlign = "center";
          ctx.fillText(c.label, x + colW / 2, 16);
          ctx.fillStyle = "#f8fafc";
          ctx.font = "700 15px Consolas, monospace";
          ctx.fillText(c.val > -69 ? `${c.val.toFixed(1)} LUFS` : "−∞ LUFS", x + colW / 2, h - 18);
          ctx.textAlign = "left";
        });
      } else {
        // Minimal Ambient
        const energy = (dbToNorm(st.peakSmooth[0], -66, -4) + dbToNorm(st.peakSmooth[1], -66, -4)) * 0.5;
        const cy = h * 0.52;
        for (let layer = 0; layer < 3; layer++) {
          ctx.beginPath();
          for (let x = 0; x <= w; x += 4) {
            const t = x / w;
            const wave =
              Math.sin(t * Math.PI * (2 + layer) + st.ambientPhase * (1 + layer * 0.35)) *
              (8 + energy * (h * 0.24)) *
              Math.sin(t * Math.PI);
            const y = cy + wave;
            if (x === 0) ctx.moveTo(x, y);
            else ctx.lineTo(x, y);
          }
          ctx.strokeStyle = layer === 0 ? palette.primary : layer === 1 ? palette.secondary : "rgba(255,255,255,0.2)";
          ctx.lineWidth = layer === 0 ? 2.4 : 1.4;
          ctx.stroke();
        }
      }

      ctx.restore();
    };

    paintCurrentFrame = drawFrame;
    drawFrame(performance.now(), true);

    const renderFrame = (now: number) => {
      rafId = requestAnimationFrame(renderFrame);
      drawFrame(now, false);
    };

    rafId = requestAnimationFrame(renderFrame);
    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener("resize", resize);
    };
  }, [height, compact]);

  return (
    <div style={{ width: "100%", height, position: "relative", borderRadius: 6, overflow: "hidden" }}>
      <canvas ref={canvasRef} style={{ display: "block", width: "100%", height: "100%" }} />
    </div>
  );
};

function drawFreqLabels(
  ctx: CanvasRenderingContext2D,
  padX: number,
  y: number,
  plotW: number,
  range: VisualizerConfig["freqRange"],
) {
  const labels =
    range === "sub"
      ? ["20", "40", "80", "160", "320", "500 Hz"]
      : range === "mid"
        ? ["200", "500", "1k", "2k", "4k", "6k Hz"]
        : range === "high"
          ? ["2k", "4k", "8k", "12k", "16k", "20k Hz"]
          : ["20", "60", "200", "1k", "4k", "10k", "20k"];
  ctx.fillStyle = "rgba(255,255,255,0.42)";
  ctx.font = "600 9.5px Consolas, monospace";
  labels.forEach((lbl, idx) => {
    const x = padX + (idx / (labels.length - 1)) * plotW;
    ctx.textAlign = idx === 0 ? "left" : idx === labels.length - 1 ? "right" : "center";
    ctx.fillText(lbl, x, y);
  });
  ctx.textAlign = "left";
}
