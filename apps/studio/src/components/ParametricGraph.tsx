import React, { useEffect, useMemo, useRef, useState } from "react";
import type {
  ChannelMode,
  CurvePoint,
  EqFilter,
  FilterKind,
  FullDspAnalysis,
  SmoothingMode,
  VisualizerSnapshot,
} from "../types/uzjam";

interface ParametricGraphProps {
  filters: EqFilter[];
  selectedFilterId: string | null;
  auditionFilterId: string | null;
  analysis: FullDspAnalysis | null;
  visualizer: VisualizerSnapshot;
  stockFrCurve?: CurvePoint[] | null;
  stockFrLabel?: string | null;
  targetCurve?: CurvePoint[] | null;
  targetLabel?: string | null;
  showSpectrum: boolean;
  showStockFr: boolean;
  showTarget: boolean;
  showPredicted: boolean;
  showIndividual: boolean;
  channelView: "stereo" | "left" | "right";
  gainRangeDb: 6 | 12 | 18 | 30;
  freqZoom: [number, number];
  smoothing: SmoothingMode;
  graphColor?: string;
  height?: number;
  onSelectFilter: (id: string | null) => void;
  onUpdateFilter: (id: string, patch: Partial<EqFilter>, commitHistory?: boolean) => void;
  onAddFilterAt: (freqHz: number, gainDb: number, kind?: FilterKind) => void;
  onDeleteFilter: (id: string) => void;
  onToggleAudition: (id: string) => void;
  onResetZoom: () => void;
}

const PAD = { left: 46, right: 18, top: 18, bottom: 28 };

function smoothLocal(points: CurvePoint[], mode: SmoothingMode): CurvePoint[] {
  const fracMap: Record<SmoothingMode, number> = {
    none: 0,
    oct24: 1 / 24,
    oct12: 1 / 12,
    oct6: 1 / 6,
    oct3: 1 / 3,
  };
  const frac = fracMap[mode];
  if (!frac || points.length < 3) return points;
  const logs = points.map((p) => Math.log2(Math.max(1, p.frequencyHz)));
  return points.map((pt, i) => {
    const c = logs[i];
    let wSum = 0;
    let vSum = 0;
    for (let j = 0; j < points.length; j++) {
      const d = Math.abs(logs[j] - c);
      if (d <= frac) {
        const w = 0.5 * (1 + Math.cos((Math.PI * d) / frac));
        wSum += w;
        vSum += points[j].db * w;
      }
    }
    return { frequencyHz: pt.frequencyHz, db: wSum > 0 ? vSum / wSum : pt.db };
  });
}

function interpCurve(points: CurvePoint[], freq: number): number {
  if (!points.length) return 0;
  if (freq <= points[0].frequencyHz) return points[0].db;
  const last = points.length - 1;
  if (freq >= points[last].frequencyHz) return points[last].db;
  let lo = 0;
  let hi = last;
  while (lo + 1 < hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].frequencyHz <= freq) lo = mid;
    else hi = mid;
  }
  const p0 = points[lo];
  const p1 = points[hi];
  const t =
    (Math.log10(freq) - Math.log10(p0.frequencyHz)) /
    Math.max(1e-9, Math.log10(p1.frequencyHz) - Math.log10(p0.frequencyHz));
  return p0.db + (p1.db - p0.db) * Math.min(1, Math.max(0, t));
}

function fmtFreq(hz: number): string {
  return hz >= 1000 ? `${(hz / 1000).toFixed(hz >= 10000 ? 1 : 2)} kHz` : `${Math.round(hz)} Hz`;
}

export const ParametricGraph: React.FC<ParametricGraphProps> = ({
  filters,
  selectedFilterId,
  auditionFilterId,
  analysis,
  visualizer,
  stockFrCurve,
  stockFrLabel,
  targetCurve,
  targetLabel,
  showSpectrum,
  showStockFr,
  showTarget,
  showPredicted,
  showIndividual,
  channelView,
  gainRangeDb,
  freqZoom,
  smoothing,
  graphColor,
  height = 350,
  onSelectFilter,
  onUpdateFilter,
  onAddFilterAt,
  onDeleteFilter,
  onToggleAudition,
  onResetZoom,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    y: number;
    freqHz: number;
    gainDb: number;
    filterId: string | null;
  } | null>(null);
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    filterId: string | null;
    freqHz: number;
    gainDb: number;
  } | null>(null);
  const dragRef = useRef<{ filterId: string; moved: boolean } | null>(null);

  const [minFreq, maxFreq] = freqZoom;
  const logMin = Math.log10(minFreq);
  const logMax = Math.log10(maxFreq);

  const smoothedStock = useMemo(
    () => (stockFrCurve ? smoothLocal(stockFrCurve, smoothing) : null),
    [stockFrCurve, smoothing],
  );
  const smoothedTarget = useMemo(
    () => (targetCurve ? smoothLocal(targetCurve, smoothing) : null),
    [targetCurve, smoothing],
  );

  const helpers = (w: number, h: number) => {
    const plotW = w - PAD.left - PAD.right;
    const plotH = h - PAD.top - PAD.bottom;
    const freqToX = (f: number) =>
      PAD.left + ((Math.log10(Math.max(10, f)) - logMin) / (logMax - logMin)) * plotW;
    const xToFreq = (x: number) => {
      const t = Math.min(1, Math.max(0, (x - PAD.left) / Math.max(1, plotW)));
      return 10 ** (logMin + t * (logMax - logMin));
    };
    const dbToY = (db: number) =>
      PAD.top + ((gainRangeDb - db) / (gainRangeDb * 2)) * plotH;
    const yToDb = (y: number) => {
      const t = Math.min(1, Math.max(0, (y - PAD.top) / Math.max(1, plotH)));
      return gainRangeDb - t * gainRangeDb * 2;
    };
    return { plotW, plotH, freqToX, xToFreq, dbToY, yToDb };
  };

  useEffect(() => {
    const canvas = canvasRef.current;
    const parent = containerRef.current;
    if (!canvas || !parent) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, parent.clientWidth);
    const h = Math.max(260, parent.clientHeight);
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }

    const { plotW, plotH, freqToX, dbToY } = helpers(w, h);
    const css = getComputedStyle(document.documentElement);
    const curveCol = graphColor || css.getPropertyValue("--graph-curve").trim() || "#f5b84c";
    const reqCol = css.getPropertyValue("--graph-requested").trim() || "rgba(56,189,248,0.72)";

    ctx.save();
    ctx.scale(dpr, dpr);
    const bgGrad = ctx.createRadialGradient(w * 0.5, 0, w * 0.05, w * 0.5, h * 0.5, w * 0.75);
    bgGrad.addColorStop(0, "#181512");
    bgGrad.addColorStop(1, "#080707");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // Clip plot area
    ctx.save();
    ctx.beginPath();
    ctx.rect(PAD.left, PAD.top, plotW, plotH);
    ctx.clip();

    // Frequency grid (warm amber hairline)
    const freqTicks = [20, 30, 50, 100, 200, 300, 500, 1000, 2000, 3000, 5000, 10000, 15000, 20000];
    ctx.strokeStyle = "rgba(245, 214, 162, 0.065)";
    ctx.lineWidth = 1;
    for (const f of freqTicks) {
      if (f < minFreq || f > maxFreq) continue;
      const x = freqToX(f);
      ctx.beginPath();
      ctx.moveTo(x, PAD.top);
      ctx.lineTo(x, PAD.top + plotH);
      ctx.stroke();
    }

    // dB grid
    const dbStep = gainRangeDb <= 6 ? 2 : gainRangeDb <= 12 ? 3 : gainRangeDb <= 18 ? 6 : 10;
    for (let db = -gainRangeDb; db <= gainRangeDb; db += dbStep) {
      const y = dbToY(db);
      ctx.strokeStyle = db === 0 ? "rgba(245, 214, 162, 0.24)" : "rgba(245, 214, 162, 0.06)";
      ctx.lineWidth = db === 0 ? 1.3 : 1;
      ctx.beginPath();
      ctx.moveTo(PAD.left, y);
      ctx.lineTo(PAD.left + plotW, y);
      ctx.stroke();
    }

    // 1. Optional live FFT spectrum overlay (soft luminous cyan/amber wash)
    if (showSpectrum && visualizer.available && visualizer.spectrumDbfs.length > 0) {
      const bins = visualizer.spectrumDbfs;
      ctx.beginPath();
      for (let i = 0; i < bins.length; i++) {
        const freq = 20 * 1000 ** (i / (bins.length - 1));
        const x = freqToX(freq);
        const norm = Math.min(1, Math.max(0, (bins[i] + 84) / 84));
        const y = PAD.top + (1 - norm) * plotH;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.lineTo(PAD.left + plotW, PAD.top + plotH);
      ctx.lineTo(PAD.left, PAD.top + plotH);
      ctx.closePath();
      const specGrad = ctx.createLinearGradient(0, PAD.top + plotH * 0.18, 0, PAD.top + plotH);
      specGrad.addColorStop(0, "rgba(56, 189, 248, 0.22)");
      specGrad.addColorStop(1, "rgba(56, 189, 248, 0.02)");
      ctx.fillStyle = specGrad;
      ctx.fill();
    }

    // 2. Headphone Stock Measured FR Overlay (clearly distinguished)
    if (showStockFr && smoothedStock && smoothedStock.length > 1) {
      ctx.beginPath();
      smoothedStock.forEach((pt, i) => {
        const x = freqToX(pt.frequencyHz);
        const y = dbToY(pt.db);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "rgba(167, 139, 250, 0.85)";
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // 3. Target Curve Overlay (dotted slate/emerald)
    if (showTarget && smoothedTarget && smoothedTarget.length > 1) {
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      smoothedTarget.forEach((pt, i) => {
        const x = freqToX(pt.frequencyHz);
        const y = dbToY(pt.db);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = "rgba(52, 211, 153, 0.8)";
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.restore();
    }

    // 4. Individual filter response curve (selected or hovered)
    const activeIndId = hoverInfo?.filterId || selectedFilterId;
    if (showIndividual && analysis && activeIndId) {
      const ind = analysis.individualCurves.find((c) => c.id === activeIndId);
      if (ind && ind.points.length > 1) {
        const pts = smoothing === "none" ? ind.points : smoothLocal(ind.points, smoothing);
        ctx.beginPath();
        pts.forEach((pt, i) => {
          const x = freqToX(pt.frequencyHz);
          const y = dbToY(pt.db);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = "rgba(255, 210, 110, 0.72)";
        ctx.lineWidth = 1.3;
        ctx.stroke();
        ctx.lineTo(freqToX(pts[pts.length - 1].frequencyHz), dbToY(0));
        ctx.lineTo(freqToX(pts[0].frequencyHz), dbToY(0));
        ctx.closePath();
        ctx.fillStyle = "rgba(255, 210, 110, 0.11)";
        ctx.fill();
      }
    }

    // 5. Combined EQ Response (Requested dashed if smoothed + Effective main bold curve)
    if (analysis) {
      const effRaw = analysis.analysis.effectiveResponse[channelView].map((p) => ({
        frequencyHz: p.frequencyHz,
        db: p.magnitudeDb,
      }));
      const reqRaw = analysis.analysis.requestedResponse[channelView].map((p) => ({
        frequencyHz: p.frequencyHz,
        db: p.magnitudeDb,
      }));
      const effPts = smoothing === "none" ? effRaw : smoothLocal(effRaw, smoothing);
      const reqPts = smoothing === "none" ? reqRaw : smoothLocal(reqRaw, smoothing);

      // Requested curve if smoothing policy modified positive gains
      if (analysis.analysis.headroom.smoothingFactor < 0.999) {
        ctx.save();
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        reqPts.forEach((pt, i) => {
          const x = freqToX(pt.frequencyHz);
          const y = dbToY(pt.db);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = reqCol;
        ctx.lineWidth = 1.4;
        ctx.stroke();
        ctx.restore();
      }

      // Effective combined EQ fill + luminous stroke
      ctx.beginPath();
      effPts.forEach((pt, i) => {
        const x = freqToX(pt.frequencyHz);
        const y = dbToY(pt.db);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      const strokeColor =
        analysis.analysis.headroom.predictedOverDb > 0.05 ? "#ef4444" : curveCol;
      ctx.strokeStyle = strokeColor;
      ctx.lineWidth = 2.7;
      ctx.shadowColor = strokeColor;
      ctx.shadowBlur = 8;
      ctx.stroke();
      ctx.shadowBlur = 0;

      ctx.lineTo(freqToX(effPts[effPts.length - 1].frequencyHz), dbToY(0));
      ctx.lineTo(freqToX(effPts[0].frequencyHz), dbToY(0));
      ctx.closePath();
      const grad = ctx.createLinearGradient(0, PAD.top, 0, PAD.top + plotH);
      grad.addColorStop(0, "rgba(245, 184, 76, 0.24)");
      grad.addColorStop(0.5, "rgba(245, 184, 76, 0.04)");
      grad.addColorStop(1, "rgba(245, 184, 76, 0.16)");
      ctx.fillStyle = grad;
      ctx.fill();

      // 6. Estimated Corrected Headphone Response (Stock FR + Effective EQ)
      if (showPredicted && smoothedStock && smoothedStock.length > 1) {
        ctx.save();
        ctx.setLineDash([7, 3]);
        ctx.beginPath();
        effPts.forEach((pt, i) => {
          const pred = interpCurve(smoothedStock, pt.frequencyHz) + pt.db;
          const x = freqToX(pt.frequencyHz);
          const y = dbToY(pred);
          if (i === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = "#f59e0b";
        ctx.lineWidth = 2.0;
        ctx.stroke();
        ctx.restore();
      }
    }

    // 7. Interactive EQ Nodes
    filters.forEach((f, idx) => {
      const x = freqToX(f.frequencyHz);
      const nodeDb = f.kind === "lowPass" || f.kind === "highPass" || f.kind === "notch" || f.kind === "bandPass" || f.kind === "allPass" ? 0 : f.gainDb;
      const y = dbToY(nodeDb);
      const isSelected = f.id === selectedFilterId;
      const isHovered = f.id === hoverInfo?.filterId;
      const isSolo = f.id === auditionFilterId;
      const r = isSelected ? 10 : isHovered ? 9 : 7.5;

      // Halo for selected/solo
      if (isSelected || isSolo) {
        ctx.beginPath();
        ctx.arc(x, y, r + 5.5, 0, Math.PI * 2);
        ctx.fillStyle = isSolo ? "rgba(245,158,11,0.34)" : "rgba(245,184,76,0.24)";
        ctx.fill();
      }

      const chColor =
        !f.enabled
          ? "#475569"
          : f.channel === "left"
            ? "#22d3ee"
            : f.channel === "right"
              ? "#f472b6"
              : curveCol;

      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = isSelected ? chColor : "#10141d";
      ctx.fill();
      ctx.lineWidth = isSelected ? 2.4 : 2;
      ctx.strokeStyle = chColor;
      ctx.stroke();

      ctx.fillStyle = isSelected ? "#06090e" : "#e2e8f0";
      ctx.font = "700 9px Consolas, monospace";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`${idx + 1}`, x, y + 0.5);
    });

    ctx.restore(); // end plot clip

    // Axis Labels
    ctx.fillStyle = "rgba(203, 213, 225, 0.58)";
    ctx.font = "600 10px Consolas, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    for (let db = -gainRangeDb; db <= gainRangeDb; db += dbStep) {
      const y = dbToY(db);
      ctx.fillText(`${db > 0 ? "+" : ""}${db}`, PAD.left - 7, y);
    }

    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    const freqLabels = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
    for (const f of freqLabels) {
      if (f < minFreq || f > maxFreq) continue;
      ctx.fillText(f >= 1000 ? `${f / 1000}k` : `${f}`, freqToX(f), PAD.top + plotH + 7);
    }

    ctx.restore();
  }, [
    filters,
    selectedFilterId,
    auditionFilterId,
    analysis,
    visualizer,
    smoothedStock,
    smoothedTarget,
    showSpectrum,
    showStockFr,
    showTarget,
    showPredicted,
    showIndividual,
    channelView,
    gainRangeDb,
    minFreq,
    maxFreq,
    smoothing,
    graphColor,
    hoverInfo,
  ]);

  const hitTestNode = (x: number, y: number): EqFilter | null => {
    const parent = containerRef.current;
    if (!parent) return null;
    const { freqToX, dbToY } = helpers(parent.clientWidth, parent.clientHeight);
    let best: { f: EqFilter; dist: number } | null = null;
    for (const f of filters) {
      const nx = freqToX(f.frequencyHz);
      const ny = dbToY(
        f.kind === "lowPass" || f.kind === "highPass" || f.kind === "notch" || f.kind === "bandPass" || f.kind === "allPass"
          ? 0
          : f.gainDb,
      );
      const d = Math.hypot(x - nx, y - ny);
      if (d <= 15 && (!best || d < best.dist)) {
        best = { f, dist: d };
      }
    }
    return best?.f ?? null;
  };

  const getLocalCoords = (clientX: number, clientY: number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0, w: 600, h: 320 };
    return { x: clientX - rect.left, y: clientY - rect.top, w: rect.width, h: rect.height };
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    setContextMenu(null);
    if (e.button !== 0) return;
    const { x, y } = getLocalCoords(e.clientX, e.clientY);
    const hit = hitTestNode(x, y);
    if (hit) {
      onSelectFilter(hit.id);
      dragRef.current = { filterId: hit.id, moved: false };
      e.currentTarget.setPointerCapture(e.pointerId);
    } else {
      onSelectFilter(null);
    }
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalCoords(e.clientX, e.clientY);
    const { xToFreq, yToDb } = helpers(w, h);
    const freqHz = Math.round(xToFreq(x) * 10) / 10;
    const gainDb = Math.round(yToDb(y) * 10) / 10;

    if (dragRef.current) {
      dragRef.current.moved = true;
      onUpdateFilter(
        dragRef.current.filterId,
        {
          frequencyHz: Math.min(20000, Math.max(20, freqHz)),
          gainDb: Math.min(30, Math.max(-30, gainDb)),
        },
        false,
      );
      setHoverInfo({ x, y, freqHz, gainDb, filterId: dragRef.current.filterId });
      return;
    }

    const hit = hitTestNode(x, y);
    setHoverInfo({ x, y, freqHz, gainDb, filterId: hit?.id ?? null });
  };

  const onPointerUp = () => {
    if (dragRef.current?.moved) {
      const f = filters.find((item) => item.id === dragRef.current?.filterId);
      if (f) {
        onUpdateFilter(f.id, { frequencyHz: f.frequencyHz, gainDb: f.gainDb }, true);
      }
    }
    dragRef.current = null;
  };

  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    const { x, y } = getLocalCoords(e.clientX, e.clientY);
    const hit = hitTestNode(x, y) || filters.find((f) => f.id === selectedFilterId);
    if (!hit) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
    const nextQ = Math.min(24, Math.max(0.1, Number((hit.q * factor).toFixed(2))));
    onUpdateFilter(hit.id, { q: nextQ }, true);
  };

  const onDoubleClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const { x, y, w, h } = getLocalCoords(e.clientX, e.clientY);
    const hit = hitTestNode(x, y);
    if (hit) {
      onUpdateFilter(hit.id, { gainDb: 0 }, true);
      return;
    }
    const { xToFreq, yToDb } = helpers(w, h);
    onAddFilterAt(Math.round(xToFreq(x)), Number(yToDb(y).toFixed(1)), "peak");
  };

  const onContextMenu = (e: React.MouseEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    const { x, y, w, h } = getLocalCoords(e.clientX, e.clientY);
    const hit = hitTestNode(x, y);
    const { xToFreq, yToDb } = helpers(w, h);
    if (hit) onSelectFilter(hit.id);
    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      filterId: hit?.id ?? null,
      freqHz: Math.round(xToFreq(x)),
      gainDb: Number(yToDb(y).toFixed(1)),
    });
  };

  const ctxFilter = contextMenu?.filterId
    ? filters.find((f) => f.id === contextMenu.filterId) ?? null
    : null;

  return (
    <div
      ref={containerRef}
      style={{
        position: "relative",
        width: "100%",
        height,
        borderRadius: 10,
        overflow: "hidden",
        border: "1.5px solid var(--glass-border)",
        boxShadow: "inset 0 4px 20px rgba(0, 0, 0, 0.8)",
      }}
      onMouseLeave={() => setHoverInfo(null)}
    >
      <canvas
        ref={canvasRef}
        style={{ display: "block", width: "100%", height: "100%", cursor: hoverInfo?.filterId ? "grab" : "crosshair" }}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
        onDoubleClick={onDoubleClick}
        onContextMenu={onContextMenu}
      />

      {/* Legend distinguishing Calculated EQ, Stock FR, Target, and Estimated Corrected */}
      <div
        style={{
          position: "absolute",
          top: 8,
          right: 12,
          display: "flex",
          gap: 10,
          fontSize: 10.5,
          background: "rgba(8,10,15,0.78)",
          padding: "3px 8px",
          borderRadius: 5,
          border: "1px solid rgba(255,255,255,0.08)",
          pointerEvents: "none",
        }}
      >
        <span style={{ color: "var(--graph-curve)" }}>━ Calculated EQ</span>
        {showStockFr && smoothedStock && (
          <span style={{ color: "#a78bfa" }}>━ {stockFrLabel || "Measured Stock FR"}</span>
        )}
        {showTarget && smoothedTarget && (
          <span style={{ color: "#34d399" }}>╌ {targetLabel || "Target Curve"}</span>
        )}
        {showPredicted && smoothedStock && (
          <span style={{ color: "#f59e0b" }}>╍ Estimated Corrected</span>
        )}
      </div>

      {/* Hover Tooltip */}
      {hoverInfo && (
        <div
          className="mono"
          style={{
            position: "absolute",
            left: Math.min(Math.max(12, hoverInfo.x + 14), (containerRef.current?.clientWidth || 600) - 185),
            top: Math.max(8, hoverInfo.y - 34),
            background: "rgba(10, 13, 20, 0.92)",
            border: "1px solid var(--border-strong)",
            borderRadius: 5,
            padding: "4px 8px",
            fontSize: 10.5,
            pointerEvents: "none",
            color: "#f1f5f9",
          }}
        >
          {(() => {
            const f = hoverInfo.filterId ? filters.find((item) => item.id === hoverInfo.filterId) : null;
            if (f) {
              return `${fmtFreq(f.frequencyHz)} · ${f.gainDb >= 0 ? "+" : ""}${f.gainDb.toFixed(1)} dB · Q ${f.q.toFixed(2)}`;
            }
            return `${fmtFreq(hoverInfo.freqHz)} · ${hoverInfo.gainDb >= 0 ? "+" : ""}${hoverInfo.gainDb.toFixed(1)} dB`;
          })()}
        </div>
      )}

      {/* Right-Click Context Menu */}
      {contextMenu && (
        <div
          className="uz-context-menu"
          style={{ left: Math.min(contextMenu.x, window.innerWidth - 210), top: Math.min(contextMenu.y, window.innerHeight - 280) }}
          onMouseLeave={() => setContextMenu(null)}
        >
          {ctxFilter ? (
            <>
              <div style={{ fontSize: 10, padding: "4px 10px", color: "var(--text-muted)", fontWeight: 700 }}>
                FILTER {filters.findIndex((f) => f.id === ctxFilter.id) + 1} · {fmtFreq(ctxFilter.frequencyHz)}
              </div>
              {(["peak", "lowShelf", "highShelf", "lowPass", "highPass", "notch", "bandPass", "allPass"] as FilterKind[]).map((kind) => (
                <button
                  key={kind}
                  onClick={() => {
                    onUpdateFilter(ctxFilter.id, { kind }, true);
                    setContextMenu(null);
                  }}
                >
                  <span>Type: {kind}</span>
                  {ctxFilter.kind === kind && <span>●</span>}
                </button>
              ))}
              {(ctxFilter.kind === "lowPass" || ctxFilter.kind === "highPass") && (
                <button
                  onClick={() => {
                    const slopes = [12, 24, 36, 48];
                    const cur = ctxFilter.slopeDbPerOct || 12;
                    const next = slopes[(slopes.indexOf(cur) + 1) % slopes.length];
                    onUpdateFilter(ctxFilter.id, { slopeDbPerOct: next }, true);
                    setContextMenu(null);
                  }}
                >
                  <span>Slope: {ctxFilter.slopeDbPerOct || 12} dB/oct</span>
                  <span>Cycle</span>
                </button>
              )}
              {(["stereo", "left", "right"] as ChannelMode[]).map((ch) => (
                <button
                  key={ch}
                  onClick={() => {
                    onUpdateFilter(ctxFilter.id, { channel: ch }, true);
                    setContextMenu(null);
                  }}
                >
                  <span>Channel: {ch}</span>
                  {ctxFilter.channel === ch && <span>●</span>}
                </button>
              ))}
              <button
                onClick={() => {
                  onUpdateFilter(ctxFilter.id, { enabled: !ctxFilter.enabled }, true);
                  setContextMenu(null);
                }}
              >
                <span>{ctxFilter.enabled ? "Bypass Filter" : "Enable Filter"}</span>
              </button>
              <button
                onClick={() => {
                  onToggleAudition(ctxFilter.id);
                  setContextMenu(null);
                }}
              >
                <span>{auditionFilterId === ctxFilter.id ? "Exit Solo Audition" : "Solo Audition"}</span>
              </button>
              <button
                style={{ color: "var(--danger)" }}
                onClick={() => {
                  onDeleteFilter(ctxFilter.id);
                  setContextMenu(null);
                }}
              >
                <span>Delete Filter</span>
              </button>
            </>
          ) : (
            <>
              <div style={{ fontSize: 10, padding: "4px 10px", color: "var(--text-muted)", fontWeight: 700 }}>
                ADD FILTER AT {fmtFreq(contextMenu.freqHz)}
              </div>
              {(["peak", "lowShelf", "highShelf", "lowPass", "highPass", "notch"] as FilterKind[]).map((kind) => (
                <button
                  key={kind}
                  onClick={() => {
                    onAddFilterAt(contextMenu.freqHz, contextMenu.gainDb, kind);
                    setContextMenu(null);
                  }}
                >
                  <span>Add {kind}</span>
                </button>
              ))}
              <button
                onClick={() => {
                  onResetZoom();
                  setContextMenu(null);
                }}
              >
                <span>Reset Graph Zoom</span>
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
};
