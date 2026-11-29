"use client";

import React, { useCallback, useMemo, useRef, useState } from "react";
import { scaleLinear } from "d3-scale";
import {
  curveCatmullRom,
  curveCatmullRomClosed,
  curveLinear,
  curveLinearClosed,
  line,
} from "d3-shape";
import { TransformComponent, TransformWrapper } from "react-zoom-pan-pinch";
import {
  Box,
  Crosshair,
  Grid3x3,
  Maximize2,
  RotateCcw,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  MathAngleSpec,
  MathCanvasData,
  MathCurvePoint,
  MathFillPattern,
  MathGridMode,
} from "@/lib/math-canvas";
import {
  ComputedAngleRender,
  SampledPoint,
  computeScreenAngleArc,
  extractPolygonAngles,
  getShapePolygonPoints,
  projectMathScene3D,
  sampleAreaSegments,
  sampleMathFunction,
} from "@/lib/math-canvas-sampler";
import {
  renderChessPiecePaths,
  resolveBoardCells,
} from "@/lib/math-canvas-paint";
import { MathLatexLabel } from "@/components/MathLatexLabel";
import { useLanguage } from "@/lib/language-context";

interface MathCanvasViewProps {
  canvas: MathCanvasData;
  mode: "card" | "fullscreen";
  onExpand?: () => void;
}

const LOGICAL_WIDTH = 720;

const LATEX_COMMAND_REGEX =
  /\\(?:frac|dfrac|tfrac|sqrt|vec|overrightarrow|begin|end|cdot|times|div|pm|mp|leq|geq|neq|approx|equiv|infty|sum|prod|int|lim|alpha|beta|gamma|delta|theta|lambda|mu|sigma|omega|pi|Delta|Sigma|Omega|bmatrix|pmatrix|vmatrix|left|right|overline|underline|hat|bar|text)\b/;

function buildTickValues(min: number, max: number, step: number): number[] {
  if (step <= 0 || max <= min) return [];
  const ticks: number[] = [];
  const first = Math.ceil(min / step) * step;
  const maxIterations = 80;
  for (let i = 0; i < maxIterations; i++) {
    const val = Number((first + i * step).toFixed(6));
    if (val > max + 1e-6) break;
    if (val >= min - 1e-6) {
      ticks.push(Math.abs(val) < 1e-9 ? 0 : val);
    }
  }
  return ticks;
}

function formatTickNumber(val: number): string {
  if (Math.abs(val) < 1e-9) return "0";
  const rounded = Number(val.toFixed(3));
  return String(rounded);
}

function resolveFillAttribute(
  fill: string | undefined,
  pattern: MathFillPattern | undefined,
  patternMap: Map<string, string>
): string {
  if (!fill) return "none";
  if (pattern && pattern !== "solid") {
    const id = patternMap.get(`${pattern}|${fill}`);
    if (id) return `url(#${id})`;
  }
  return fill;
}

export function MathCanvasView({
  canvas,
  mode,
  onExpand,
}: MathCanvasViewProps) {
  const { language } = useLanguage();
  const isCard = mode === "card";
  const has3D = Boolean(canvas.scene3d);

  const [showGuideOverride, setShowGuideOverride] = useState<boolean | null>(
    null
  );
  const [showDotsOverride, setShowDotsOverride] = useState<boolean | null>(
    null
  );
  const [zoomScale, setZoomScale] = useState<number>(1);
  const [hoverCoord, setHoverCoord] = useState<{ x: number; y: number } | null>(
    null
  );
  const [orbitActive, setOrbitActive] = useState<boolean>(has3D && !isCard);

  // Live 3D Orbit State (keyed by canvas.id so new canvases default cleanly)
  const [orbitOverride, setOrbitOverride] = useState<{
    canvasId: string;
    azimuth: number;
    elevation: number;
  } | null>(null);

  const orbitAngles = useMemo(
    () =>
      orbitOverride && orbitOverride.canvasId === canvas.id
        ? { azimuth: orbitOverride.azimuth, elevation: orbitOverride.elevation }
        : {
            azimuth: canvas.scene3d?.azimuthDeg ?? 36,
            elevation: canvas.scene3d?.elevationDeg ?? 24,
          },
    [
      orbitOverride,
      canvas.id,
      canvas.scene3d?.azimuthDeg,
      canvas.scene3d?.elevationDeg,
    ]
  );

  const stageRef = useRef<HTMLDivElement | null>(null);
  const orbitDragRef = useRef<{
    startX: number;
    startY: number;
    startAz: number;
    startEl: number;
  } | null>(null);

  const effectiveGridMode: MathGridMode = useMemo(() => {
    if (showGuideOverride === null) return canvas.gridMode;
    if (canvas.gridMode === "invisible" || canvas.gridMode === "faint") {
      return showGuideOverride ? "faint" : "invisible";
    }
    return showGuideOverride ? "axes" : "invisible";
  }, [canvas.gridMode, showGuideOverride]);

  const isGuideVisible = effectiveGridMode !== "invisible";
  const showAnnotationDots =
    showDotsOverride !== null
      ? showDotsOverride
      : canvas.showAnnotationDots !== false;

  const logicalHeight =
    canvas.canvasHeight === "compact"
      ? 360
      : canvas.canvasHeight === "tall"
        ? 540
        : 440;

  const pad = useMemo(() => {
    if (effectiveGridMode === "axes") {
      return { top: 28, right: 34, bottom: 32, left: 38 };
    }
    return { top: 24, right: 24, bottom: 24, left: 24 };
  }, [effectiveGridMode]);

  const xScale = useMemo(
    () =>
      scaleLinear()
        .domain([canvas.xMin, canvas.xMax])
        .range([pad.left, LOGICAL_WIDTH - pad.right]),
    [canvas.xMin, canvas.xMax, pad.left, pad.right]
  );

  const yScale = useMemo(
    () =>
      scaleLinear()
        .domain([canvas.yMin, canvas.yMax])
        .range([logicalHeight - pad.bottom, pad.top]),
    [canvas.yMin, canvas.yMax, logicalHeight, pad.bottom, pad.top]
  );

  const xTicks = useMemo(
    () => buildTickValues(canvas.xMin, canvas.xMax, canvas.xStep || 1),
    [canvas.xMin, canvas.xMax, canvas.xStep]
  );

  const yTicks = useMemo(
    () => buildTickValues(canvas.yMin, canvas.yMax, canvas.yStep || 1),
    [canvas.yMin, canvas.yMax, canvas.yStep]
  );

  // Sample 2D Functions (Cartesian, Parametric, Polar) + Area Fills
  const sampledFunctions = useMemo(() => {
    const pathGen = line<SampledPoint>()
      .defined((d) => d.valid)
      .x((d) => xScale(d.x))
      .y((d) => yScale(d.y))
      .curve(curveCatmullRom.alpha(0.5));

    const areaPathGen = line<MathCurvePoint>()
      .x((d) => xScale(d.x))
      .y((d) => yScale(d.y))
      .curve(curveLinearClosed);

    return canvas.functions.map((fn) => {
      const pts = sampleMathFunction(
        fn,
        canvas.xMin,
        canvas.xMax,
        canvas.yMin,
        canvas.yMax
      );
      const d = pathGen(pts) || "";

      const areaPaths: string[] = [];
      if (fn.fillToY !== undefined || fn.fillColor) {
        const baseline = fn.fillToY ?? 0;
        const segments = sampleAreaSegments(pts, baseline);
        for (const seg of segments) {
          const ad = areaPathGen(seg);
          if (ad) areaPaths.push(ad);
        }
      }

      const validPts = pts.filter(
        (p) =>
          p.valid &&
          p.y >= canvas.yMin &&
          p.y <= canvas.yMax &&
          p.x >= canvas.xMin &&
          p.x <= canvas.xMax
      );
      const labelPt =
        validPts.length > 0
          ? validPts[Math.floor(validPts.length * 0.72)]
          : null;
      return { fn, d, areaPaths, labelPt };
    });
  }, [
    canvas.functions,
    canvas.xMin,
    canvas.xMax,
    canvas.yMin,
    canvas.yMax,
    xScale,
    yScale,
  ]);

  // Curves & Polygons
  const curvePaths = useMemo(() => {
    return canvas.curves.map((curveSpec) => {
      const curveType = curveSpec.closed
        ? curveSpec.smooth !== false
          ? curveCatmullRomClosed.alpha(0.5)
          : curveLinearClosed
        : curveSpec.smooth !== false
          ? curveCatmullRom.alpha(0.5)
          : curveLinear;

      const gen = line<MathCurvePoint>()
        .x((pt) => xScale(pt.x))
        .y((pt) => yScale(pt.y))
        .curve(curveType);

      const d = gen(curveSpec.points) || "";
      const midPt =
        curveSpec.points[Math.floor(curveSpec.points.length / 2)] || null;
      return { curveSpec, d, midPt };
    });
  }, [canvas.curves, xScale, yScale]);

  // Shapes -> polygon points cache
  const shapeDetails = useMemo(() => {
    const polyGen = line<MathCurvePoint>()
      .x((pt) => xScale(pt.x))
      .y((pt) => yScale(pt.y))
      .curve(curveLinearClosed);

    return canvas.shapes.map((shape) => {
      const polyPts = getShapePolygonPoints(shape);
      const polyPath =
        (shape.type === "polygon" || shape.type === "regularPolygon") && polyPts
          ? polyGen(polyPts) || ""
          : "";
      return { shape, polyPts, polyPath };
    });
  }, [canvas.shapes, xScale, yScale]);

  // Project 3D Scene via Math.js linear algebra
  const projected3D = useMemo(() => {
    if (!canvas.scene3d) return null;
    return projectMathScene3D(
      canvas.scene3d,
      canvas.xMin,
      canvas.xMax,
      canvas.yMin,
      canvas.yMax,
      orbitAngles.azimuth,
      orbitAngles.elevation
    );
  }, [
    canvas.scene3d,
    canvas.xMin,
    canvas.xMax,
    canvas.yMin,
    canvas.yMax,
    orbitAngles.azimuth,
    orbitAngles.elevation,
  ]);

  // Compute all Angle Arcs & Degree Readouts
  const computedAngles = useMemo(() => {
    const specs: MathAngleSpec[] = [];
    if (canvas.angles) {
      specs.push(...canvas.angles);
    }
    for (const c of canvas.curves) {
      if (c.showAngles && c.closed && !c.smooth && c.points.length >= 3) {
        specs.push(...extractPolygonAngles(c.points, c.color));
      }
    }
    for (const { shape, polyPts } of shapeDetails) {
      if (shape.showAngles && polyPts && polyPts.length >= 3) {
        specs.push(...extractPolygonAngles(polyPts, shape.color));
      }
    }

    const rendered: ComputedAngleRender[] = [];
    for (const spec of specs) {
      const res = computeScreenAngleArc(spec, xScale, yScale);
      if (res) rendered.push(res);
    }
    return rendered;
  }, [canvas.angles, canvas.curves, shapeDetails, xScale, yScale]);

  // SVG Pattern Definitions for Hatched / Dotted / Crosshatched Fills
  const patternMap = useMemo(() => {
    const map = new Map<string, string>();
    let idx = 0;
    const register = (pattern?: MathFillPattern, fill?: string) => {
      if (!pattern || pattern === "solid" || !fill) return;
      const key = `${pattern}|${fill}`;
      if (!map.has(key)) {
        map.set(key, `pat-${mode}-${canvas.id}-${idx++}`);
      }
    };
    canvas.curves.forEach((c) => register(c.fillPattern, c.fill));
    canvas.shapes.forEach((s) => register(s.fillPattern, s.fill));
    return map;
  }, [canvas.curves, canvas.shapes, mode, canvas.id]);

  // Arrow Markers for all used colors
  const colorToMarkerId = useMemo(() => {
    const set = new Set<string>(["#1F1E1D", "#6B6A65"]);
    canvas.lines.forEach((l) => set.add(l.color));
    canvas.curves.forEach((c) => set.add(c.color));
    if (projected3D) {
      projected3D.axes.forEach((a) => set.add(a.color));
      projected3D.edges.forEach((e) => set.add(e.color));
    }
    const map = new Map<string, string>();
    Array.from(set).forEach((color, idx) => {
      map.set(color, `arrow-${mode}-${canvas.id}-${idx}`);
    });
    return map;
  }, [canvas.lines, canvas.curves, projected3D, mode, canvas.id]);

  const originX = useMemo(() => {
    if (canvas.xMin <= 0 && canvas.xMax >= 0) return xScale(0);
    return xScale(canvas.xMin);
  }, [canvas.xMin, canvas.xMax, xScale]);

  const originY = useMemo(() => {
    if (canvas.yMin <= 0 && canvas.yMax >= 0) return yScale(0);
    return yScale(canvas.yMin);
  }, [canvas.yMin, canvas.yMax, yScale]);

  const clientToLogical = useCallback(
    (clientX: number, clientY: number) => {
      const el = stageRef.current;
      if (!el) return null;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const lx = ((clientX - rect.left) / rect.width) * LOGICAL_WIDTH;
      const ly = ((clientY - rect.top) / rect.height) * logicalHeight;
      return { lx, ly };
    },
    [logicalHeight]
  );

  const handleStagePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!orbitActive || !has3D) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    orbitDragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startAz: orbitAngles.azimuth,
      startEl: orbitAngles.elevation,
    };
  };

  const handleStagePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const pos = clientToLogical(e.clientX, e.clientY);
    if (pos) {
      const mathX = xScale.invert(pos.lx);
      const mathY = yScale.invert(pos.ly);
      if (
        mathX >= canvas.xMin - 1 &&
        mathX <= canvas.xMax + 1 &&
        mathY >= canvas.yMin - 1 &&
        mathY <= canvas.yMax + 1
      ) {
        setHoverCoord({ x: mathX, y: mathY });
      } else {
        setHoverCoord(null);
      }
    }

    if (orbitActive && orbitDragRef.current) {
      const dx = e.clientX - orbitDragRef.current.startX;
      const dy = e.clientY - orbitDragRef.current.startY;
      setOrbitOverride({
        canvasId: canvas.id,
        azimuth: (orbitDragRef.current.startAz - dx * 0.55) % 360,
        elevation: Math.max(
          -85,
          Math.min(85, orbitDragRef.current.startEl + dy * 0.45)
        ),
      });
    }
  };

  const handleStagePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (orbitDragRef.current) {
      orbitDragRef.current = null;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }
  };

  const clipId = `plot-clip-${mode}-${canvas.id}`;
  const curveLineGen = useMemo(
    () =>
      line<{ x: number; y: number }>()
        .x((d) => xScale(d.x))
        .y((d) => yScale(d.y))
        .curve(curveLinear),
    [xScale, yScale]
  );

  const stageCursorClass =
    orbitActive && has3D
      ? "cursor-grab active:cursor-grabbing"
      : zoomScale > 1.02 || !isCard
        ? "cursor-grab active:cursor-grabbing"
        : "cursor-default";

  return (
    <TransformWrapper
      initialScale={1}
      minScale={0.75}
      maxScale={5}
      centerOnInit
      wheel={isCard ? { disabled: true } : { step: 0.14 }}
      panning={
        orbitActive && has3D
          ? { disabled: true }
          : isCard
            ? { disabled: zoomScale <= 1.02, velocityDisabled: true }
            : { disabled: false }
      }
      pinch={{ disabled: orbitActive && has3D }}
      doubleClick={{ mode: "reset", disabled: orbitActive && has3D }}
      onTransform={(_, state) => setZoomScale(state.scale)}
    >
      {({ zoomIn, zoomOut, resetTransform }) => (
        <div
          className={`relative w-full bg-white select-none flex flex-col ${
            isCard
              ? "overflow-hidden"
              : "flex-1 min-h-0 items-center justify-center overflow-hidden"
          }`}
        >
          {/* Floating Top-Right View Controls */}
          <div className="absolute top-2 right-2 z-20 flex flex-wrap items-center justify-end gap-1 rounded-xl bg-white border border-[#E5E3DC] p-1 shadow-sm">
            {has3D && (
              <button
                type="button"
                onClick={() => setOrbitActive((prev) => !prev)}
                className={`min-h-[30px] px-2 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                  orbitActive
                    ? "bg-[#1F1E1D] text-white"
                    : "text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D]"
                }`}
                title={
                  language === "en"
                    ? "Drag to rotate 3D view"
                    : "ลากเพื่อหมุนมุมมอง 3D"
                }
              >
                <Box className="w-3.5 h-3.5 shrink-0" />
                <span className="hidden sm:inline">3D</span>
              </button>
            )}

            <button
              type="button"
              onClick={() =>
                setShowDotsOverride((prev) => !(prev ?? showAnnotationDots))
              }
              className={`min-w-[30px] min-h-[30px] px-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1 transition-colors cursor-pointer ${
                showAnnotationDots
                  ? "bg-[#EFECE4] text-[#1F1E1D]"
                  : "text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D]"
              }`}
              title={
                language === "en"
                  ? "Toggle text anchor dots"
                  : "แสดง/ซ่อนจุดมาร์กตำแหน่งข้อความ"
              }
            >
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() =>
                setShowGuideOverride((prev) =>
                  prev === null ? !isGuideVisible : !prev
                )
              }
              className={`min-w-[30px] min-h-[30px] px-2 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                isGuideVisible
                  ? "bg-[#EFECE4] text-[#1F1E1D]"
                  : "text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D]"
              }`}
              aria-label={
                language === "en" ? "Toggle X-Y grid" : "แสดง/ซ่อนเส้นพิกัด X-Y"
              }
              title={
                language === "en" ? "Toggle X-Y grid" : "แสดง/ซ่อนเส้นพิกัด X-Y"
              }
            >
              <Grid3x3 className="w-3.5 h-3.5 shrink-0" />
              {!isCard && (
                <span className="hidden sm:inline">
                  {language === "en" ? "Grid" : "เส้นพิกัด"}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => zoomOut(0.25)}
              className="min-w-[30px] min-h-[30px] rounded-lg text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D] inline-flex items-center justify-center transition-colors cursor-pointer"
              aria-label={language === "en" ? "Zoom out" : "ซูมออก"}
              title={language === "en" ? "Zoom out" : "ซูมออก"}
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>

            <button
              type="button"
              onClick={() => {
                resetTransform();
                if (has3D && canvas.scene3d) {
                  setOrbitOverride(null);
                }
              }}
              className="min-h-[30px] px-1.5 rounded-lg text-[11px] font-medium text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D] tabular-nums inline-flex items-center justify-center gap-1 transition-colors cursor-pointer"
              aria-label={language === "en" ? "Reset view" : "รีเซ็ตมุมมอง"}
              title={language === "en" ? "Reset view" : "รีเซ็ตมุมมอง"}
            >
              {zoomScale !== 1 ? (
                <span>{Math.round(zoomScale * 100)}%</span>
              ) : (
                <RotateCcw className="w-3 h-3" />
              )}
            </button>

            <button
              type="button"
              onClick={() => zoomIn(0.25)}
              className="min-w-[30px] min-h-[30px] rounded-lg text-[#6B6A65] hover:bg-[#FAF9F5] hover:text-[#1F1E1D] inline-flex items-center justify-center transition-colors cursor-pointer"
              aria-label={language === "en" ? "Zoom in" : "ซูมเข้า"}
              title={language === "en" ? "Zoom in" : "ซูมเข้า"}
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>

            {isCard && onExpand && (
              <button
                type="button"
                onClick={onExpand}
                className="min-w-[30px] min-h-[30px] rounded-lg text-[#1F1E1D] hover:bg-[#EFECE4] inline-flex items-center justify-center transition-colors cursor-pointer border-l border-[#E5E3DC] pl-1"
                aria-label={
                  language === "en" ? "Open fullscreen" : "ขยายเต็มจอ"
                }
                title={language === "en" ? "Fullscreen" : "ขยายเต็มจอ"}
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Subtle Live Coordinate & 3D Angle Readout (Bottom-Left) */}
          {(hoverCoord || has3D) && (
            <div className="pointer-events-none absolute bottom-2 left-2 z-20 flex items-center gap-1.5 rounded-lg bg-white border border-[#E5E3DC] px-2 py-0.5 text-[11px] text-[#6B6A65] tabular-nums">
              {hoverCoord && (
                <span>
                  ({formatTickNumber(hoverCoord.x)},{" "}
                  {formatTickNumber(hoverCoord.y)})
                </span>
              )}
              {has3D && (
                <span className="text-[#1F1E1D] font-medium">
                  {hoverCoord ? "· " : ""}
                  3D ({Math.round(orbitAngles.azimuth)}°,{" "}
                  {Math.round(orbitAngles.elevation)}°)
                </span>
              )}
            </div>
          )}

          {/* Zoomable & Pannable Stage */}
          <TransformComponent
            wrapperStyle={{
              width: "100%",
              height: isCard ? "auto" : "100%",
              maxHeight: isCard ? "460px" : "100%",
            }}
            contentStyle={{
              width: "100%",
              height: isCard ? "auto" : "100%",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <div
              ref={stageRef}
              onPointerDown={handleStagePointerDown}
              onPointerMove={handleStagePointerMove}
              onPointerUp={handleStagePointerUp}
              onPointerCancel={handleStagePointerUp}
              onPointerLeave={() => setHoverCoord(null)}
              className={`relative w-full max-w-full bg-white ${stageCursorClass}`}
              style={{
                aspectRatio: `${LOGICAL_WIDTH} / ${logicalHeight}`,
                maxHeight: isCard ? "460px" : "100%",
                width: isCard ? "100%" : "min(100%, 1080px)",
                touchAction: orbitActive && has3D ? "none" : "auto",
              }}
            >
              {/* Layer 1: Crisp Vector SVG (100% Opaque Solid Colors) */}
              <svg
                viewBox={`0 0 ${LOGICAL_WIDTH} ${logicalHeight}`}
                className="w-full h-full block"
              >
                <defs>
                  <clipPath id={clipId}>
                    <rect
                      x={pad.left}
                      y={pad.top}
                      width={LOGICAL_WIDTH - pad.left - pad.right}
                      height={logicalHeight - pad.top - pad.bottom}
                    />
                  </clipPath>

                  {Array.from(patternMap.entries()).map(([key, id]) => {
                    const [patType, color] = key.split("|");
                    if (patType === "dots") {
                      return (
                        <pattern
                          key={id}
                          id={id}
                          width="8"
                          height="8"
                          patternUnits="userSpaceOnUse"
                        >
                          <circle cx="4" cy="4" r="1.4" fill={color} />
                        </pattern>
                      );
                    }
                    if (patType === "crosshatch") {
                      return (
                        <pattern
                          key={id}
                          id={id}
                          width="8"
                          height="8"
                          patternUnits="userSpaceOnUse"
                        >
                          <path
                            d="M 0 8 L 8 0 M 0 0 L 8 8"
                            stroke={color}
                            strokeWidth="1.1"
                          />
                        </pattern>
                      );
                    }
                    return (
                      <pattern
                        key={id}
                        id={id}
                        width="8"
                        height="8"
                        patternTransform="rotate(45 0 0)"
                        patternUnits="userSpaceOnUse"
                      >
                        <line
                          x1="0"
                          y1="0"
                          x2="0"
                          y2="8"
                          stroke={color}
                          strokeWidth="1.6"
                        />
                      </pattern>
                    );
                  })}

                  {Array.from(colorToMarkerId.entries()).map(([color, id]) => (
                    <marker
                      key={id}
                      id={id}
                      viewBox="0 0 10 10"
                      refX="8"
                      refY="5"
                      markerWidth="6.5"
                      markerHeight="6.5"
                      orient="auto-start-reverse"
                    >
                      <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill={color} />
                    </marker>
                  ))}
                </defs>

                {/* Paper Surface */}
                <rect
                  x={0}
                  y={0}
                  width={LOGICAL_WIDTH}
                  height={logicalHeight}
                  fill={canvas.backgroundColor || "#FFFFFF"}
                />

                {/* Grid Lines */}
                {effectiveGridMode !== "invisible" && (
                  <g>
                    {xTicks.map((tx) => {
                      const px = xScale(tx);
                      return (
                        <line
                          key={`gx-${tx}`}
                          x1={px}
                          y1={pad.top}
                          x2={px}
                          y2={logicalHeight - pad.bottom}
                          stroke={
                            effectiveGridMode === "faint" ? "#EAE7DF" : "#EFECE4"
                          }
                          strokeWidth={1}
                          strokeDasharray={
                            effectiveGridMode === "faint" ? "3 3" : undefined
                          }
                        />
                      );
                    })}
                    {yTicks.map((ty) => {
                      const py = yScale(ty);
                      return (
                        <line
                          key={`gy-${ty}`}
                          x1={pad.left}
                          y1={py}
                          x2={LOGICAL_WIDTH - pad.right}
                          y2={py}
                          stroke={
                            effectiveGridMode === "faint" ? "#EAE7DF" : "#EFECE4"
                          }
                          strokeWidth={1}
                          strokeDasharray={
                            effectiveGridMode === "faint" ? "3 3" : undefined
                          }
                        />
                      );
                    })}
                  </g>
                )}

                {/* Faint Edge Numbers */}
                {effectiveGridMode === "faint" && (
                  <g
                    fill="#8C8A84"
                    fontSize="9.5"
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {xTicks.map((tx, idx) =>
                      idx % 2 === 0 ? (
                        <text
                          key={`flx-${tx}`}
                          x={xScale(tx)}
                          y={logicalHeight - pad.bottom + 12}
                          textAnchor="middle"
                        >
                          {formatTickNumber(tx)}
                        </text>
                      ) : null
                    )}
                    {yTicks.map((ty, idx) =>
                      idx % 2 === 0 ? (
                        <text
                          key={`fly-${ty}`}
                          x={pad.left - 5}
                          y={yScale(ty) + 3}
                          textAnchor="end"
                        >
                          {formatTickNumber(ty)}
                        </text>
                      ) : null
                    )}
                  </g>
                )}

                {/* Full Axes & Ticks */}
                {effectiveGridMode === "axes" && (
                  <g>
                    <line
                      x1={pad.left}
                      y1={originY}
                      x2={LOGICAL_WIDTH - pad.right + 8}
                      y2={originY}
                      stroke="#6B6A65"
                      strokeWidth={1.5}
                      markerEnd={`url(#${colorToMarkerId.get("#6B6A65")})`}
                    />
                    <line
                      x1={originX}
                      y1={logicalHeight - pad.bottom}
                      x2={originX}
                      y2={pad.top - 8}
                      stroke="#6B6A65"
                      strokeWidth={1.5}
                      markerEnd={`url(#${colorToMarkerId.get("#6B6A65")})`}
                    />

                    {xTicks.map((tx) => {
                      if (
                        Math.abs(tx) < 1e-9 &&
                        canvas.xMin <= 0 &&
                        canvas.xMax >= 0
                      ) {
                        return null;
                      }
                      const px = xScale(tx);
                      const labelY = Math.min(
                        logicalHeight - pad.bottom + 14,
                        originY + 14
                      );
                      return (
                        <g key={`tx-${tx}`}>
                          <line
                            x1={px}
                            y1={originY - 3}
                            x2={px}
                            y2={originY + 3}
                            stroke="#6B6A65"
                            strokeWidth={1}
                          />
                          <text
                            x={px}
                            y={labelY}
                            textAnchor="middle"
                            fontSize="10.5"
                            fill="#6B6A65"
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {formatTickNumber(tx)}
                          </text>
                        </g>
                      );
                    })}

                    {yTicks.map((ty) => {
                      if (
                        Math.abs(ty) < 1e-9 &&
                        canvas.yMin <= 0 &&
                        canvas.yMax >= 0
                      ) {
                        return null;
                      }
                      const py = yScale(ty);
                      const labelX = Math.max(pad.left - 6, originX - 7);
                      return (
                        <g key={`ty-${ty}`}>
                          <line
                            x1={originX - 3}
                            y1={py}
                            x2={originX + 3}
                            y2={py}
                            stroke="#6B6A65"
                            strokeWidth={1}
                          />
                          <text
                            x={labelX}
                            y={py + 3.5}
                            textAnchor="end"
                            fontSize="10.5"
                            fill="#6B6A65"
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {formatTickNumber(ty)}
                          </text>
                        </g>
                      );
                    })}

                    {canvas.xMin <= 0 &&
                      canvas.xMax >= 0 &&
                      canvas.yMin <= 0 &&
                      canvas.yMax >= 0 && (
                        <text
                          x={originX - 6}
                          y={originY + 13}
                          textAnchor="end"
                          fontSize="10.5"
                          fill="#6B6A65"
                        >
                          0
                        </text>
                      )}

                    {canvas.xLabel && (
                      <text
                        x={LOGICAL_WIDTH - pad.right + 12}
                        y={originY + 4}
                        textAnchor="start"
                        fontSize="11.5"
                        fontWeight="600"
                        fill="#1F1E1D"
                      >
                        {canvas.xLabel}
                      </text>
                    )}
                    {canvas.yLabel && (
                      <text
                        x={originX}
                        y={pad.top - 13}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill="#1F1E1D"
                      >
                        {canvas.yLabel}
                      </text>
                    )}
                  </g>
                )}

                {/* Clipped Mathematical Geometry Layer */}
                <g clipPath={`url(#${clipId})`}>
                  {/* Structured Grids / Chessboards / Simulation Boards */}
                  {canvas.boards?.map((board, bIdx) => {
                    const bx1 = xScale(board.x);
                    const bx2 = xScale(board.x + board.width);
                    const by1 = yScale(board.y + board.height);
                    const by2 = yScale(board.y);
                    const left = Math.min(bx1, bx2);
                    const top = Math.min(by1, by2);
                    const bw = Math.abs(bx2 - bx1);
                    const bh = Math.abs(by2 - by1);
                    const cw = bw / board.cols;
                    const ch = bh / board.rows;
                    const cellMap = resolveBoardCells(board);
                    const isChecker = board.style === "checkerboard";
                    const lightCol =
                      board.lightColor || (isChecker ? "#F0D9B5" : "#FFFFFF");
                    const darkCol =
                      board.darkColor || (isChecker ? "#B58863" : "#F5F3EE");
                    const borderCol = board.borderColor || "#3D2B1F";
                    const lineCol =
                      board.gridLineColor ||
                      (isChecker ? "#8C6D4F" : "#CBD5E1");
                    const isChessCoord =
                      Boolean(board.preset) ||
                      (board.rows === 8 && board.cols === 8 && isChecker);

                    return (
                      <g key={`board-${bIdx}`}>
                        {Array.from({ length: board.rows }).map((_, r) =>
                          Array.from({ length: board.cols }).map((__, c) => {
                            const cell = cellMap.get(`${r}-${c}`);
                            const defaultFill = isChecker
                              ? (r + c) % 2 === 0
                                ? lightCol
                                : darkCol
                              : lightCol;
                            const fillCol = cell?.fill || defaultFill;
                            const cx = left + c * cw;
                            const cy = top + r * ch;
                            const pieceSpec = cell?.piece
                              ? renderChessPiecePaths(cell.piece)
                              : null;

                            return (
                              <g key={`cell-${r}-${c}`}>
                                <rect
                                  x={cx}
                                  y={cy}
                                  width={cw}
                                  height={ch}
                                  fill={fillCol}
                                  fillOpacity={1}
                                  stroke={lineCol}
                                  strokeOpacity={1}
                                  strokeWidth={0.8}
                                />
                                {cell?.highlight && (
                                  <rect
                                    x={cx + 1.5}
                                    y={cy + 1.5}
                                    width={Math.max(1, cw - 3)}
                                    height={Math.max(1, ch - 3)}
                                    fill="none"
                                    stroke={cell.highlight}
                                    strokeOpacity={1}
                                    strokeWidth={2.2}
                                  />
                                )}
                                {pieceSpec && (
                                  <svg
                                    x={cx + cw * 0.08}
                                    y={cy + ch * 0.08}
                                    width={cw * 0.84}
                                    height={ch * 0.84}
                                    viewBox="0 0 45 45"
                                  >
                                    {pieceSpec.paths.map((pd, pIdx) => (
                                      <path
                                        key={`pp-${pIdx}`}
                                        d={pd}
                                        fill={
                                          pieceSpec.isWhite
                                            ? "#FFFFFF"
                                            : "#1F1E1D"
                                        }
                                        stroke={
                                          pieceSpec.isWhite
                                            ? "#1F1E1D"
                                            : "#F8FAFC"
                                        }
                                        strokeWidth={
                                          pieceSpec.isWhite ? 1.8 : 1.1
                                        }
                                        strokeLinejoin="round"
                                        strokeLinecap="round"
                                      />
                                    ))}
                                    {pieceSpec.circles?.map((cr, cIdx) => (
                                      <circle
                                        key={`pc-${cIdx}`}
                                        cx={cr.cx}
                                        cy={cr.cy}
                                        r={cr.r}
                                        fill={
                                          pieceSpec.isWhite
                                            ? "#FFFFFF"
                                            : "#1F1E1D"
                                        }
                                        stroke={
                                          pieceSpec.isWhite
                                            ? "#1F1E1D"
                                            : "#F8FAFC"
                                        }
                                        strokeWidth={
                                          pieceSpec.isWhite ? 1.6 : 1
                                        }
                                      />
                                    ))}
                                  </svg>
                                )}
                                {cell?.text && (
                                  <text
                                    x={cx + cw / 2}
                                    y={cy + ch / 2 + 4}
                                    textAnchor="middle"
                                    fontSize={Math.max(
                                      9,
                                      Math.min(15, Math.min(cw, ch) * 0.42)
                                    )}
                                    fontWeight="600"
                                    fill={cell.textColor || "#1F1E1D"}
                                  >
                                    {cell.text}
                                  </text>
                                )}
                              </g>
                            );
                          })
                        )}

                        <rect
                          x={left}
                          y={top}
                          width={bw}
                          height={bh}
                          fill="none"
                          stroke={borderCol}
                          strokeOpacity={1}
                          strokeWidth={2}
                        />

                        {board.showCoordinates && (
                          <g
                            fill="#6B6A65"
                            fontSize="10"
                            fontWeight="600"
                            style={{ fontVariantNumeric: "tabular-nums" }}
                          >
                            {Array.from({ length: board.cols }).map((_, c) => (
                              <text
                                key={`bc-${c}`}
                                x={left + (c + 0.5) * cw}
                                y={top + bh + 13}
                                textAnchor="middle"
                              >
                                {isChessCoord && c < 26
                                  ? String.fromCharCode(97 + c)
                                  : String(c + 1)}
                              </text>
                            ))}
                            {Array.from({ length: board.rows }).map((_, r) => (
                              <text
                                key={`br-${r}`}
                                x={left - 7}
                                y={top + (r + 0.5) * ch + 3.5}
                                textAnchor="end"
                              >
                                {isChessCoord
                                  ? String(board.rows - r)
                                  : String(r + 1)}
                              </text>
                            ))}
                          </g>
                        )}
                      </g>
                    );
                  })}

                  {/* 3D Math.js Projected Scene (100% Opaque Solid Faces & Strokes) */}
                  {projected3D && (
                    <g>
                      {projected3D.faces.map((face, fIdx) => (
                        <polygon
                          key={`f3d-${fIdx}`}
                          points={face.points
                            .map((pt) => `${xScale(pt.x)},${yScale(pt.y)}`)
                            .join(" ")}
                          fill={face.fill}
                          fillOpacity={1}
                          stroke={face.stroke}
                          strokeOpacity={1}
                          strokeWidth={face.strokeWidth}
                          strokeLinejoin="round"
                        />
                      ))}

                      {projected3D.axes.map((ax, aIdx) => {
                        const markerId = colorToMarkerId.get(ax.color);
                        return (
                          <g key={`ax3d-${aIdx}`}>
                            <line
                              x1={xScale(ax.x1)}
                              y1={yScale(ax.y1)}
                              x2={xScale(ax.x2)}
                              y2={yScale(ax.y2)}
                              stroke={ax.color}
                              strokeOpacity={1}
                              strokeWidth={ax.strokeWidth}
                              markerEnd={
                                markerId ? `url(#${markerId})` : undefined
                              }
                            />
                            {ax.label && (
                              <text
                                x={xScale(ax.x2) + 6}
                                y={yScale(ax.y2) - 4}
                                fontSize="11"
                                fontWeight="700"
                                fill={ax.color}
                                stroke="#FFFFFF"
                                strokeWidth={3}
                                paintOrder="stroke"
                              >
                                {ax.label}
                              </text>
                            )}
                          </g>
                        );
                      })}

                      {projected3D.edges.map((ed, eIdx) => {
                        const markerId = colorToMarkerId.get(ed.color);
                        return (
                          <line
                            key={`e3d-${eIdx}`}
                            x1={xScale(ed.x1)}
                            y1={yScale(ed.y1)}
                            x2={xScale(ed.x2)}
                            y2={yScale(ed.y2)}
                            stroke={ed.color}
                            strokeOpacity={1}
                            strokeWidth={ed.strokeWidth}
                            strokeDasharray={ed.dashed ? "5 4" : undefined}
                            strokeLinecap="round"
                            markerStart={
                              ed.arrowStart && markerId
                                ? `url(#${markerId})`
                                : undefined
                            }
                            markerEnd={
                              ed.arrowEnd && markerId
                                ? `url(#${markerId})`
                                : undefined
                            }
                          />
                        );
                      })}

                      {projected3D.curves.map((c3, cIdx) => {
                        const d = curveLineGen(c3.points);
                        return d ? (
                          <path
                            key={`c3d-${cIdx}`}
                            d={d}
                            fill="none"
                            stroke={c3.color}
                            strokeOpacity={1}
                            strokeWidth={c3.strokeWidth}
                            strokeDasharray={c3.dashed ? "6 4" : undefined}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        ) : null;
                      })}

                      {projected3D.points.map((pt, pIdx) => (
                        <g key={`p3d-${pIdx}`}>
                          {!pt.label || pt.depth < 100 ? (
                            <circle
                              cx={xScale(pt.x)}
                              cy={yScale(pt.y)}
                              r={3.5}
                              fill={pt.color}
                              fillOpacity={1}
                              stroke="#FFFFFF"
                              strokeWidth={1.2}
                            />
                          ) : null}
                          {pt.label && (
                            <text
                              x={xScale(pt.x) + 6}
                              y={yScale(pt.y) - 5}
                              fontSize="11"
                              fontWeight="600"
                              fill={pt.color}
                              stroke="#FFFFFF"
                              strokeWidth={3.2}
                              paintOrder="stroke"
                            >
                              {pt.label}
                            </text>
                          )}
                        </g>
                      ))}
                    </g>
                  )}

                  {/* 2D Shapes (100% Opaque Solid Fills & Strokes) */}
                  {shapeDetails.map(({ shape: s, polyPath }, idx) => {
                    const fillAttr = resolveFillAttribute(
                      s.fill,
                      s.fillPattern,
                      patternMap
                    );

                    if (s.type === "circle" && s.r) {
                      const cx = xScale(s.x);
                      const cy = yScale(s.y);
                      const rx = Math.abs(xScale(s.x + s.r) - cx);
                      const ry = Math.abs(yScale(s.y + s.r) - cy);
                      return (
                        <ellipse
                          key={`shape-${idx}`}
                          cx={cx}
                          cy={cy}
                          rx={rx}
                          ry={ry}
                          fill={fillAttr}
                          fillOpacity={1}
                          stroke={s.color}
                          strokeOpacity={1}
                          strokeWidth={s.strokeWidth || 2}
                          strokeDasharray={s.dashed ? "5 4" : undefined}
                        />
                      );
                    }
                    if (s.type === "ellipse" && s.rx && s.ry) {
                      const cx = xScale(s.x);
                      const cy = yScale(s.y);
                      const rx = Math.abs(xScale(s.x + s.rx) - cx);
                      const ry = Math.abs(yScale(s.y + s.ry) - cy);
                      return (
                        <ellipse
                          key={`shape-${idx}`}
                          cx={cx}
                          cy={cy}
                          rx={rx}
                          ry={ry}
                          transform={
                            s.rotationDeg
                              ? `rotate(${-s.rotationDeg} ${cx} ${cy})`
                              : undefined
                          }
                          fill={fillAttr}
                          fillOpacity={1}
                          stroke={s.color}
                          strokeOpacity={1}
                          strokeWidth={s.strokeWidth || 2}
                          strokeDasharray={s.dashed ? "5 4" : undefined}
                        />
                      );
                    }
                    if (s.type === "rect" && s.width && s.height) {
                      const x1 = xScale(s.x);
                      const x2 = xScale(s.x + s.width);
                      const y1 = yScale(s.y + s.height);
                      const y2 = yScale(s.y);
                      return (
                        <rect
                          key={`shape-${idx}`}
                          x={Math.min(x1, x2)}
                          y={Math.min(y1, y2)}
                          width={Math.abs(x2 - x1)}
                          height={Math.abs(y2 - y1)}
                          fill={fillAttr}
                          fillOpacity={1}
                          stroke={s.color}
                          strokeOpacity={1}
                          strokeWidth={s.strokeWidth || 2}
                          strokeDasharray={s.dashed ? "5 4" : undefined}
                        />
                      );
                    }
                    if (
                      (s.type === "polygon" || s.type === "regularPolygon") &&
                      polyPath
                    ) {
                      return (
                        <path
                          key={`shape-${idx}`}
                          d={polyPath}
                          fill={fillAttr}
                          fillOpacity={1}
                          stroke={s.color}
                          strokeOpacity={1}
                          strokeWidth={s.strokeWidth || 2}
                          strokeDasharray={s.dashed ? "5 4" : undefined}
                          strokeLinejoin="round"
                        />
                      );
                    }
                    return null;
                  })}

                  {/* Solid Shaded Areas under Math.js Functions */}
                  {sampledFunctions.map(({ fn, areaPaths }, idx) =>
                    areaPaths.map((ad, aIdx) => (
                      <path
                        key={`fn-area-${idx}-${aIdx}`}
                        d={ad}
                        fill={fn.fillColor || fn.color}
                        fillOpacity={1}
                        stroke="none"
                      />
                    ))
                  )}

                  {/* Sampled Math.js Function Curves */}
                  {sampledFunctions.map(({ fn, d }, idx) =>
                    d ? (
                      <path
                        key={`fn-${idx}`}
                        d={d}
                        fill="none"
                        stroke={fn.color}
                        strokeOpacity={1}
                        strokeWidth={fn.strokeWidth || 2.4}
                        strokeDasharray={fn.dashed ? "6 4" : undefined}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    ) : null
                  )}

                  {/* Point-to-Point Splines / Polygons / Curves */}
                  {curvePaths.map(({ curveSpec, d }, idx) => {
                    if (!d) return null;
                    const markerId = colorToMarkerId.get(curveSpec.color);
                    const fillAttr = resolveFillAttribute(
                      curveSpec.fill,
                      curveSpec.fillPattern,
                      patternMap
                    );
                    return (
                      <g key={`curve-${idx}`}>
                        <path
                          d={d}
                          fill={fillAttr}
                          fillOpacity={1}
                          stroke={curveSpec.color}
                          strokeOpacity={1}
                          strokeWidth={curveSpec.strokeWidth || 2.2}
                          strokeDasharray={curveSpec.dashed ? "6 4" : undefined}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                          markerEnd={
                            curveSpec.arrowEnd && markerId
                              ? `url(#${markerId})`
                              : undefined
                          }
                        />
                        {curveSpec.showVertices &&
                          curveSpec.points.map((pt, pIdx) => (
                            <circle
                              key={`cv-${pIdx}`}
                              cx={xScale(pt.x)}
                              cy={yScale(pt.y)}
                              r={3.5}
                              fill={curveSpec.color}
                              fillOpacity={1}
                              stroke="#FFFFFF"
                              strokeWidth={1.3}
                            />
                          ))}
                      </g>
                    );
                  })}

                  {/* Lines & Vectors */}
                  {canvas.lines.map((ln, idx) => {
                    const markerId = colorToMarkerId.get(ln.color);
                    return (
                      <line
                        key={`line-${idx}`}
                        x1={xScale(ln.x1)}
                        y1={yScale(ln.y1)}
                        x2={xScale(ln.x2)}
                        y2={yScale(ln.y2)}
                        stroke={ln.color}
                        strokeOpacity={1}
                        strokeWidth={ln.strokeWidth || 2}
                        strokeDasharray={ln.dashed ? "6 4" : undefined}
                        strokeLinecap="round"
                        markerStart={
                          ln.arrowStart && markerId
                            ? `url(#${markerId})`
                            : undefined
                        }
                        markerEnd={
                          ln.arrowEnd && markerId
                            ? `url(#${markerId})`
                            : undefined
                        }
                      />
                    );
                  })}

                  {/* Angle Arcs, Right-Angle Squares & Degree Sectors */}
                  {computedAngles.map((ang, idx) => (
                    <g key={`ang-${idx}`} pointerEvents="none">
                      {ang.fill && (
                        <path
                          d={ang.sectorPath}
                          fill={ang.fill}
                          fillOpacity={1}
                          stroke="none"
                        />
                      )}
                      <path
                        d={ang.arcPath}
                        fill="none"
                        stroke={ang.color}
                        strokeOpacity={1}
                        strokeWidth={1.8}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </g>
                  ))}

                  {/* Plotted Points */}
                  {canvas.points.map((pt, idx) => (
                    <circle
                      key={`pt-${idx}`}
                      cx={xScale(pt.x)}
                      cy={yScale(pt.y)}
                      r={pt.radius ?? 4.2}
                      fill={pt.style === "hollow" ? "#FFFFFF" : pt.color}
                      fillOpacity={1}
                      stroke={pt.color}
                      strokeOpacity={1}
                      strokeWidth={2}
                    />
                  ))}
                </g>

                {/* Crisp Inline Labels & Annotation Anchor Dots */}
                <g pointerEvents="none">
                  {computedAngles.map((ang, idx) =>
                    ang.degreeText ? (
                      <text
                        key={`ang-lbl-${idx}`}
                        x={ang.labelX}
                        y={ang.labelY + 3.5}
                        textAnchor="middle"
                        fontSize="10.5"
                        fontWeight="600"
                        fill={ang.color}
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                        style={{ fontVariantNumeric: "tabular-nums" }}
                      >
                        {ang.degreeText}
                      </text>
                    ) : null
                  )}

                  {canvas.lines.map((ln, idx) =>
                    ln.label ? (
                      <text
                        key={`line-lbl-${idx}`}
                        x={(xScale(ln.x1) + xScale(ln.x2)) / 2}
                        y={(yScale(ln.y1) + yScale(ln.y2)) / 2 - 7}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill={ln.color}
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                      >
                        {ln.label}
                      </text>
                    ) : null
                  )}

                  {sampledFunctions.map(({ fn, labelPt }, idx) =>
                    fn.label && labelPt ? (
                      <text
                        key={`fn-lbl-${idx}`}
                        x={xScale(labelPt.x)}
                        y={yScale(labelPt.y) - 9}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill={fn.color}
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                      >
                        {fn.label}
                      </text>
                    ) : null
                  )}

                  {curvePaths.map(({ curveSpec, midPt }, idx) =>
                    curveSpec.label && midPt ? (
                      <text
                        key={`curve-lbl-${idx}`}
                        x={xScale(midPt.x)}
                        y={yScale(midPt.y) - 9}
                        textAnchor="middle"
                        fontSize="11.5"
                        fontWeight="600"
                        fill={curveSpec.color}
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                      >
                        {curveSpec.label}
                      </text>
                    ) : null
                  )}

                  {canvas.points.map((pt, idx) =>
                    pt.label ? (
                      <text
                        key={`pt-lbl-${idx}`}
                        x={xScale(pt.x) + 8}
                        y={yScale(pt.y) - 6}
                        textAnchor="start"
                        fontSize="11.5"
                        fontWeight="600"
                        fill={pt.color}
                        stroke="#FFFFFF"
                        strokeWidth={3.5}
                        paintOrder="stroke"
                      >
                        {pt.label}
                      </text>
                    ) : null
                  )}

                  {showAnnotationDots &&
                    canvas.annotations.map((ann, idx) => {
                      if (ann.showAnchorDot === false) return null;
                      const ax = xScale(ann.x);
                      const ay = yScale(ann.y);
                      const dotCol = ann.dotColor || ann.color;
                      return (
                        <g key={`ann-dot-${idx}`}>
                          <circle
                            cx={ax}
                            cy={ay}
                            r={4.5}
                            fill="#FFFFFF"
                            fillOpacity={1}
                            stroke={dotCol}
                            strokeOpacity={1}
                            strokeWidth={1.2}
                          />
                          <circle
                            cx={ax}
                            cy={ay}
                            r={2.5}
                            fill={dotCol}
                            fillOpacity={1}
                          />
                        </g>
                      );
                    })}
                </g>
              </svg>

              {/* Layer 2: Percentage-Anchored KaTeX Math, Fractions, Matrices, Text Overlay */}
              <div className="pointer-events-none absolute inset-0 overflow-hidden">
                {canvas.annotations.map((ann, idx) => {
                  const px = xScale(ann.x);
                  const py = yScale(ann.y);
                  const leftPct = (px / LOGICAL_WIDTH) * 100;
                  const topPct = (py / logicalHeight) * 100;

                  const hasDot =
                    showAnnotationDots && ann.showAnchorDot !== false;

                  let transformStr = "translate(-50%, -50%)";
                  if (hasDot) {
                    if (ann.align === "left") {
                      transformStr = "translate(8px, -50%)";
                    } else if (ann.align === "right") {
                      transformStr = "translate(calc(-100% - 8px), -50%)";
                    } else {
                      transformStr = "translate(-50%, calc(-100% - 7px))";
                    }
                  } else {
                    const tx =
                      ann.align === "left"
                        ? "0%"
                        : ann.align === "right"
                          ? "-100%"
                          : "-50%";
                    transformStr = `translate(${tx}, -50%)`;
                  }

                  const sizeClass =
                    ann.fontSize === "lg"
                      ? "text-[15px] sm:text-[17px]"
                      : ann.fontSize === "sm"
                        ? "text-[11px] sm:text-[12px]"
                        : "text-[13px] sm:text-[14px]";

                  const shouldUseLatex =
                    Boolean(ann.isLatex) ||
                    LATEX_COMMAND_REGEX.test(ann.content);

                  return (
                    <div
                      key={`ann-${idx}`}
                      className={`absolute leading-tight whitespace-nowrap ${sizeClass} ${
                        ann.background !== false
                          ? "bg-white px-1.5 py-0.5 rounded-md"
                          : ""
                      }`}
                      style={{
                        left: `${leftPct}%`,
                        top: `${topPct}%`,
                        transform: transformStr,
                        color: ann.color,
                      }}
                    >
                      <MathLatexLabel
                        content={ann.content}
                        isLatex={shouldUseLatex}
                      />
                    </div>
                  );
                })}
              </div>
            </div>
          </TransformComponent>
        </div>
      )}
    </TransformWrapper>
  );
}
