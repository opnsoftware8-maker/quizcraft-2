import { create, all } from "mathjs";
import type {
  Math3DCurveSpec,
  Math3DSolidSpec,
  Math3DSurfaceSpec,
  MathAngleSpec,
  MathCurvePoint,
  MathFunctionSpec,
  MathScene3DSpec,
  MathShapeSpec,
} from "@/lib/math-canvas";

const math = create(all, {});
try {
  math.import(
    {
      import: () => {
        throw new Error("Disabled");
      },
      createUnit: () => {
        throw new Error("Disabled");
      },
    },
    { override: true }
  );
} catch {
  // ignore
}

export interface SampledPoint {
  x: number;
  y: number;
  valid: boolean;
}

function normalizeMathExpr(raw: string): string {
  let expr = raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/π/g, "pi")
    .replace(/θ/g, "theta")
    .replace(/\*\*/g, "^")
    .replace(/^[yf]\s*\(\s*x\s*\)\s*=\s*/i, "")
    .replace(/^y\s*=\s*/i, "")
    .replace(/^r\s*\(\s*(?:theta|t)\s*\)\s*=\s*/i, "")
    .replace(/^r\s*=\s*/i, "")
    .replace(/^z\s*\(\s*x\s*,\s*y\s*\)\s*=\s*/i, "")
    .replace(/^z\s*=\s*/i, "")
    .replace(/\bln\s*\(/gi, "log(")
    .replace(/\blg\s*\(/gi, "log10(")
    .replace(/\barcsin\s*\(/gi, "asin(")
    .replace(/\barccos\s*\(/gi, "acos(")
    .replace(/\barctan\s*\(/gi, "atan(")
    .replace(/\bcosec\s*\(/gi, "csc(")
    .trim();

  // Convert simple |expr| absolute value bars into abs(expr)
  if (expr.includes("|") && !expr.includes("||")) {
    expr = expr.replace(/\|([^|]+)\|/g, "abs($1)");
  }

  return expr;
}

function safeCompile(expr: string) {
  const cleaned = normalizeMathExpr(expr);
  if (!cleaned) return null;
  try {
    return math.compile(cleaned);
  } catch {
    return null;
  }
}

function safeEvalNumber(
  compiled: { evaluate: (scope: Record<string, unknown>) => unknown },
  scope: Record<string, unknown>
): number | null {
  try {
    const raw = compiled.evaluate(scope);
    const val = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

export function sampleMathFunction(
  fn: MathFunctionSpec,
  canvasXMin: number,
  canvasXMax: number,
  canvasYMin: number,
  canvasYMax: number,
  sampleCount = 360
): SampledPoint[] {
  const kind = fn.kind || "cartesian";

  if (kind === "parametric" && fn.xExpr && fn.yExpr) {
    const cx = safeCompile(fn.xExpr);
    const cy = safeCompile(fn.yExpr);
    if (!cx || !cy) return [];
    const tMin = fn.tMin ?? 0;
    const tMax = fn.tMax !== undefined && fn.tMax > tMin ? fn.tMax : tMin + Math.PI * 2;
    const pts: SampledPoint[] = [];
    const steps = Math.max(sampleCount, 360);
    for (let i = 0; i <= steps; i++) {
      const t = tMin + ((tMax - tMin) * i) / steps;
      const x = safeEvalNumber(cx, { t, theta: t });
      const y = safeEvalNumber(cy, { t, theta: t });
      if (x === null || y === null) {
        pts.push({ x: 0, y: 0, valid: false });
      } else {
        pts.push({ x, y, valid: true });
      }
    }
    return pts;
  }

  if (kind === "polar") {
    const cr = safeCompile(fn.rExpr || fn.expr);
    if (!cr) return [];
    const tMin = fn.tMin ?? 0;
    const tMax = fn.tMax !== undefined && fn.tMax > tMin ? fn.tMax : tMin + Math.PI * 2;
    const pts: SampledPoint[] = [];
    const steps = Math.max(sampleCount, 360);
    for (let i = 0; i <= steps; i++) {
      const theta = tMin + ((tMax - tMin) * i) / steps;
      const r = safeEvalNumber(cr, { theta, t: theta, x: theta });
      if (r === null) {
        pts.push({ x: 0, y: 0, valid: false });
      } else {
        pts.push({
          x: r * Math.cos(theta),
          y: r * Math.sin(theta),
          valid: true,
        });
      }
    }
    return pts;
  }

  // Standard Cartesian y = f(x)
  const start = fn.xMin !== undefined ? Math.max(canvasXMin, fn.xMin) : canvasXMin;
  const end = fn.xMax !== undefined ? Math.min(canvasXMax, fn.xMax) : canvasXMax;
  if (end <= start) return [];

  const compiled = safeCompile(fn.expr);
  if (!compiled) return [];

  const ySpan = Math.max(1e-6, canvasYMax - canvasYMin);
  const yPad = ySpan * 0.45;
  const pts: SampledPoint[] = [];

  for (let i = 0; i <= sampleCount; i++) {
    const x = start + ((end - start) * i) / sampleCount;
    const y = safeEvalNumber(compiled, { x });
    if (y === null) {
      pts.push({ x, y: 0, valid: false });
      continue;
    }

    const prev = pts[pts.length - 1];
    if (prev && prev.valid && Math.abs(y - prev.y) > ySpan * 1.45) {
      // Check midpoint to distinguish steep continuous slope from asymptote
      const midX = (prev.x + x) / 2;
      const midY = safeEvalNumber(compiled, { x: midX });
      const isContinuous =
        midY !== null &&
        ((prev.y <= midY && midY <= y) || (prev.y >= midY && midY >= y)) &&
        Math.abs(midY - prev.y) < ySpan * 1.1 &&
        Math.abs(y - midY) < ySpan * 1.1;

      if (!isContinuous) {
        pts.push({ x, y: 0, valid: false });
        continue;
      } else if (midY !== null) {
        pts.push({
          x: midX,
          y: Math.max(canvasYMin - yPad, Math.min(canvasYMax + yPad, midY)),
          valid: true,
        });
      }
    }

    const clampedY = Math.max(canvasYMin - yPad, Math.min(canvasYMax + yPad, y));
    pts.push({ x, y: clampedY, valid: true });
  }

  return pts;
}

export function sampleAreaSegments(
  pts: SampledPoint[],
  fillToY: number
): MathCurvePoint[][] {
  const segments: MathCurvePoint[][] = [];
  let current: MathCurvePoint[] = [];

  for (const pt of pts) {
    if (pt.valid) {
      current.push({ x: pt.x, y: pt.y });
    } else if (current.length >= 2) {
      segments.push(closeAreaSegment(current, fillToY));
      current = [];
    } else {
      current = [];
    }
  }
  if (current.length >= 2) {
    segments.push(closeAreaSegment(current, fillToY));
  }
  return segments;
}

function closeAreaSegment(
  pts: MathCurvePoint[],
  fillToY: number
): MathCurvePoint[] {
  const first = pts[0];
  const last = pts[pts.length - 1];
  return [
    { x: first.x, y: fillToY },
    ...pts,
    { x: last.x, y: fillToY },
  ];
}

export function sampleAreaBetweenFunctions(
  fn: MathFunctionSpec,
  canvasXMin: number,
  canvasXMax: number,
  canvasYMin: number,
  canvasYMax: number,
  sampleCount = 240
): MathCurvePoint[][] {
  if (!fn.fillToExpr || (fn.kind && fn.kind !== "cartesian")) return [];
  const start = fn.xMin !== undefined ? Math.max(canvasXMin, fn.xMin) : canvasXMin;
  const end = fn.xMax !== undefined ? Math.min(canvasXMax, fn.xMax) : canvasXMax;
  if (end <= start) return [];

  const c1 = safeCompile(fn.expr);
  const c2 = safeCompile(fn.fillToExpr);
  if (!c1 || !c2) return [];

  const ySpan = Math.max(1e-6, canvasYMax - canvasYMin);
  const yPad = ySpan * 0.45;
  const clampY = (val: number) =>
    Math.max(canvasYMin - yPad, Math.min(canvasYMax + yPad, val));

  const segments: MathCurvePoint[][] = [];
  let upper: MathCurvePoint[] = [];
  let lower: MathCurvePoint[] = [];

  for (let i = 0; i <= sampleCount; i++) {
    const x = start + ((end - start) * i) / sampleCount;
    const y1 = safeEvalNumber(c1, { x });
    const y2 = safeEvalNumber(c2, { x });
    if (y1 === null || y2 === null) {
      if (upper.length >= 2) {
        segments.push([...upper, ...lower.reverse()]);
      }
      upper = [];
      lower = [];
      continue;
    }
    upper.push({ x, y: clampY(y1) });
    lower.push({ x, y: clampY(y2) });
  }

  if (upper.length >= 2) {
    segments.push([...upper, ...lower.reverse()]);
  }

  return segments;
}

export function getShapePolygonPoints(shape: MathShapeSpec): MathCurvePoint[] | null {
  if (shape.type === "polygon" && shape.points && shape.points.length >= 3) {
    return shape.points;
  }
  if (shape.type === "regularPolygon" && shape.r && shape.sides) {
    const sides = Math.max(3, Math.round(shape.sides));
    const rotRad = ((shape.rotationDeg ?? 0) * Math.PI) / 180;
    const pts: MathCurvePoint[] = [];
    for (let i = 0; i < sides; i++) {
      const a = rotRad + (i * 2 * Math.PI) / sides;
      pts.push({
        x: shape.x + shape.r * Math.cos(a),
        y: shape.y + shape.r * Math.sin(a),
      });
    }
    return pts;
  }
  if (shape.type === "rect" && shape.width && shape.height) {
    return [
      { x: shape.x, y: shape.y },
      { x: shape.x + shape.width, y: shape.y },
      { x: shape.x + shape.width, y: shape.y + shape.height },
      { x: shape.x, y: shape.y + shape.height },
    ];
  }
  return null;
}

export function getShapeLabelAnchor(shape: MathShapeSpec): MathCurvePoint | null {
  if (shape.type === "rect" && shape.width && shape.height) {
    return { x: shape.x + shape.width / 2, y: shape.y + shape.height / 2 };
  }
  if (shape.type === "circle" || shape.type === "ellipse" || shape.type === "regularPolygon") {
    return { x: shape.x, y: shape.y };
  }
  if (shape.type === "sector" && shape.r) {
    const a1 = shape.startAngleDeg ?? 0;
    const a2 = shape.endAngleDeg ?? 90;
    const midRad = (((a1 + a2) / 2) * Math.PI) / 180;
    return {
      x: shape.x + shape.r * 0.58 * Math.cos(midRad),
      y: shape.y + shape.r * 0.58 * Math.sin(midRad),
    };
  }
  if (shape.type === "polygon" && shape.points && shape.points.length >= 3) {
    const sum = shape.points.reduce(
      (acc, p) => ({ x: acc.x + p.x, y: acc.y + p.y }),
      { x: 0, y: 0 }
    );
    return {
      x: sum.x / shape.points.length,
      y: sum.y / shape.points.length,
    };
  }
  return null;
}

export interface ComputedAngleRender {
  arcPath: string;
  sectorPath: string;
  labelX: number;
  labelY: number;
  degreeText: string;
  degrees: number;
  isRightAngle: boolean;
  color: string;
  fill?: string;
  fillOpacity: number;
}

function formatDegreeValue(deg: number): string {
  const rounded = Math.round(deg * 10) / 10;
  return Number.isInteger(rounded) ? `${rounded}°` : `${rounded.toFixed(1)}°`;
}

export function computeScreenAngleArc(
  spec: MathAngleSpec,
  xScale: (x: number) => number,
  yScale: (y: number) => number
): ComputedAngleRender | null {
  const vx = xScale(spec.vertex.x);
  const vy = yScale(spec.vertex.y);
  if (!Number.isFinite(vx) || !Number.isFinite(vy)) return null;

  let scrStartAngle: number; // SVG screen angle (rad, +y is down)
  let scrEndAngle: number;
  let mathDegrees: number;

  if (spec.p1 && spec.p2) {
    const dx1m = spec.p1.x - spec.vertex.x;
    const dy1m = spec.p1.y - spec.vertex.y;
    const dx2m = spec.p2.x - spec.vertex.x;
    const dy2m = spec.p2.y - spec.vertex.y;
    const len1m = Math.hypot(dx1m, dy1m);
    const len2m = Math.hypot(dx2m, dy2m);
    if (len1m < 1e-9 || len2m < 1e-9) return null;

    // True mathematical angle in math space using dot & cross products
    const dot = dx1m * dx2m + dy1m * dy2m;
    const cross = dx1m * dy2m - dy1m * dx2m;
    let rad = Math.acos(Math.max(-1, Math.min(1, dot / (len1m * len2m))));
    if (spec.reflex) {
      rad = 2 * Math.PI - rad;
    }
    mathDegrees = (rad * 180) / Math.PI;

    const sx1 = xScale(spec.p1.x) - vx;
    const sy1 = yScale(spec.p1.y) - vy;
    const sx2 = xScale(spec.p2.x) - vx;
    const sy2 = yScale(spec.p2.y) - vy;
    if (Math.hypot(sx1, sy1) < 1e-6 || Math.hypot(sx2, sy2) < 1e-6) return null;

    const a1 = Math.atan2(sy1, sx1);
    const a2 = Math.atan2(sy2, sx2);

    // Pick shortest sweep unless reflex is requested
    let diff = a2 - a1;
    while (diff <= -Math.PI) diff += 2 * Math.PI;
    while (diff > Math.PI) diff -= 2 * Math.PI;
    if (spec.reflex) {
      diff = diff >= 0 ? diff - 2 * Math.PI : diff + 2 * Math.PI;
    } else if (Math.abs(cross) > 1e-9 && Math.abs(Math.abs(diff) - Math.PI) < 1e-6) {
      diff = Math.PI;
    }
    scrStartAngle = a1;
    scrEndAngle = a1 + diff;
  } else if (
    spec.startAngleDeg !== undefined &&
    spec.endAngleDeg !== undefined
  ) {
    // Math standard angles (CCW from +X) -> SVG y is inverted (-sin)
    mathDegrees = Math.abs(spec.endAngleDeg - spec.startAngleDeg);
    scrStartAngle = (-spec.startAngleDeg * Math.PI) / 180;
    scrEndAngle = (-spec.endAngleDeg * Math.PI) / 180;
  } else {
    return null;
  }

  const sweepDelta = scrEndAngle - scrStartAngle;
  if (Math.abs(sweepDelta) < 1e-4) return null;

  const isRightAngle =
    spec.rightAngleSquare !== undefined
      ? spec.rightAngleSquare
      : Math.abs(mathDegrees - 90) < 0.35;

  const r = spec.radius ?? (isRightAngle ? 18 : 26);

  let arcPath = "";
  let sectorPath = "";
  let bisectorAngle = scrStartAngle + sweepDelta / 2;

  if (isRightAngle && !spec.reflex) {
    const ux1 = Math.cos(scrStartAngle);
    const uy1 = Math.sin(scrStartAngle);
    const ux2 = Math.cos(scrEndAngle);
    const uy2 = Math.sin(scrEndAngle);
    const p1x = vx + ux1 * r;
    const p1y = vy + uy1 * r;
    const p2x = vx + ux2 * r;
    const p2y = vy + uy2 * r;
    const cornerX = vx + (ux1 + ux2) * r;
    const cornerY = vy + (uy1 + uy2) * r;
    arcPath = `M ${p1x.toFixed(2)} ${p1y.toFixed(2)} L ${cornerX.toFixed(2)} ${cornerY.toFixed(2)} L ${p2x.toFixed(2)} ${p2y.toFixed(2)}`;
    sectorPath = `M ${vx.toFixed(2)} ${vy.toFixed(2)} L ${p1x.toFixed(2)} ${p1y.toFixed(2)} L ${cornerX.toFixed(2)} ${cornerY.toFixed(2)} L ${p2x.toFixed(2)} ${p2y.toFixed(2)} Z`;
    bisectorAngle = Math.atan2(uy1 + uy2, ux1 + ux2);
  } else {
    const x1 = vx + r * Math.cos(scrStartAngle);
    const y1 = vy + r * Math.sin(scrStartAngle);
    const x2 = vx + r * Math.cos(scrEndAngle);
    const y2 = vy + r * Math.sin(scrEndAngle);
    const largeArc = Math.abs(sweepDelta) > Math.PI ? 1 : 0;
    const sweepFlag = sweepDelta >= 0 ? 1 : 0;
    arcPath = `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweepFlag} ${x2.toFixed(2)} ${y2.toFixed(2)}`;
    sectorPath = `M ${vx.toFixed(2)} ${vy.toFixed(2)} L ${x1.toFixed(2)} ${y1.toFixed(2)} A ${r} ${r} 0 ${largeArc} ${sweepFlag} ${x2.toFixed(2)} ${y2.toFixed(2)} Z`;
  }

  const labelRadius = r + (isRightAngle ? 16 : 15);
  const labelX = vx + labelRadius * Math.cos(bisectorAngle);
  const labelY = vy + labelRadius * Math.sin(bisectorAngle);

  const degStr = formatDegreeValue(mathDegrees);
  const degreeText = spec.label
    ? spec.showDegrees !== false
      ? `${spec.label} (${degStr})`
      : spec.label
    : spec.showDegrees !== false
      ? degStr
      : "";

  return {
    arcPath,
    sectorPath,
    labelX,
    labelY,
    degreeText,
    degrees: mathDegrees,
    isRightAngle,
    color: spec.color,
    fill: spec.fill,
    fillOpacity: 1,
  };
}

export function extractPolygonAngles(
  pts: MathCurvePoint[],
  color: string
): MathAngleSpec[] {
  if (pts.length < 3) return [];
  // Deduplicate consecutive identical points (and closing duplicate if any)
  const clean: MathCurvePoint[] = [];
  for (const p of pts) {
    const prev = clean[clean.length - 1];
    if (!prev || Math.hypot(p.x - prev.x, p.y - prev.y) > 1e-6) {
      clean.push(p);
    }
  }
  if (
    clean.length > 2 &&
    Math.hypot(
      clean[0].x - clean[clean.length - 1].x,
      clean[0].y - clean[clean.length - 1].y
    ) < 1e-6
  ) {
    clean.pop();
  }
  if (clean.length < 3) return [];

  // Signed area to detect CCW vs CW winding so reflex interior angles in concave polygons work properly
  let signedArea = 0;
  for (let i = 0; i < clean.length; i++) {
    const a = clean[i];
    const b = clean[(i + 1) % clean.length];
    signedArea += a.x * b.y - b.x * a.y;
  }
  const isCCW = signedArea >= 0;

  const out: MathAngleSpec[] = [];
  for (let i = 0; i < clean.length; i++) {
    const prev = clean[(i - 1 + clean.length) % clean.length];
    const curr = clean[i];
    const next = clean[(i + 1) % clean.length];
    // Cross product (curr - prev) x (next - curr) or (next - curr) x (prev - curr)
    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    // In CCW polygon, interior turn from (curr->next) to (curr->prev) has cross(v2, v1) > 0
    const cross = v2x * v1y - v2y * v1x;
    const isInteriorReflex = isCCW ? cross < -1e-7 : cross > 1e-7;

    out.push({
      vertex: curr,
      p1: prev,
      p2: next,
      color,
      showDegrees: true,
      reflex: isInteriorReflex,
    });
  }
  return out;
}

// ============================================================================
// 3D Math.js Linear Algebra & Projection Engine
// ============================================================================

export interface Projected2D {
  x: number;
  y: number;
  depth: number;
}

export interface ProjectedFace3D {
  points: { x: number; y: number }[];
  fill: string;
  opacity: number;
  stroke: string;
  strokeWidth: number;
  depth: number;
  wireframe: boolean;
}

export interface ProjectedEdge3D {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth: number;
  dashed: boolean;
  arrowStart?: boolean;
  arrowEnd?: boolean;
  depth: number;
  label?: string;
}

export interface ProjectedCurve3D {
  points: { x: number; y: number }[];
  color: string;
  strokeWidth: number;
  dashed: boolean;
  depth: number;
  label?: string;
}

export interface ProjectedPoint3D {
  x: number;
  y: number;
  color: string;
  depth: number;
  label?: string;
}

export interface Projected3DScene {
  faces: ProjectedFace3D[];
  edges: ProjectedEdge3D[];
  curves: ProjectedCurve3D[];
  points: ProjectedPoint3D[];
  axes: ProjectedEdge3D[];
}

function buildRotationMatrix3D(azimuthDeg: number, elevationDeg: number) {
  const az = (azimuthDeg * Math.PI) / 180;
  const el = (elevationDeg * Math.PI) / 180;

  // World coordinates: X right-ish, Y depth-ish, Z up
  // First rotate around Z by azimuth, then tilt around X by (90 - elevation)
  const cosAz = Math.cos(az);
  const sinAz = Math.sin(az);
  const cosEl = Math.cos(el);
  const sinEl = Math.sin(el);

  const rz = math.matrix([
    [cosAz, -sinAz, 0],
    [sinAz, cosAz, 0],
    [0, 0, 1],
  ]);

  // View matrix mapping rotated world (x', y', z') to camera (camX, camY_up, camDepth)
  const view = math.matrix([
    [1, 0, 0],
    [0, sinEl, cosEl],
    [0, cosEl, -sinEl],
  ]);

  return math.multiply(view, rz) as math.Matrix;
}

function rotatePointWithMatrix(
  pt: [number, number, number],
  rotMat: math.Matrix
): [number, number, number] {
  const res = math.multiply(rotMat, [pt[0], pt[1], pt[2]]) as math.Matrix;
  const arr = res.valueOf() as number[];
  return [arr[0], arr[1], arr[2]];
}

function projectCameraPoint(
  cam: [number, number, number],
  perspective: number,
  centerX: number,
  centerY: number,
  scale: number
): Projected2D {
  const denom = 1 + cam[2] * perspective * 0.14;
  const factor = denom > 0.2 ? 1 / denom : 5;
  return {
    x: centerX + cam[0] * scale * factor,
    y: centerY + cam[1] * scale * factor,
    depth: cam[2],
  };
}

function shadeColorWithIntensity(hexOrCss: string, intensity: number): string {
  const trimmed = hexOrCss.trim();
  let r: number | null = null;
  let g: number | null = null;
  let b: number | null = null;

  const m6 = /^#([0-9a-fA-F]{6})$/.exec(trimmed);
  const m3 = /^#([0-9a-fA-F]{3})$/.exec(trimmed);
  const mRgb = /^rgb\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)$/i.exec(trimmed);

  if (m6) {
    const num = parseInt(m6[1], 16);
    r = (num >> 16) & 255;
    g = (num >> 8) & 255;
    b = num & 255;
  } else if (m3) {
    r = parseInt(m3[1][0] + m3[1][0], 16);
    g = parseInt(m3[1][1] + m3[1][1], 16);
    b = parseInt(m3[1][2] + m3[1][2], 16);
  } else if (mRgb) {
    r = Number(mRgb[1]);
    g = Number(mRgb[2]);
    b = Number(mRgb[3]);
  }

  if (r === null || g === null || b === null) {
    return trimmed;
  }

  const factor = 0.68 + intensity * 0.4;
  const sr = Math.max(0, Math.min(255, Math.round(r * factor)));
  const sg = Math.max(0, Math.min(255, Math.round(g * factor)));
  const sb = Math.max(0, Math.min(255, Math.round(b * factor)));
  return `rgb(${sr}, ${sg}, ${sb})`;
}

interface RawSolidMesh {
  vertices: [number, number, number][];
  faces: number[][];
  edges?: [number, number][];
}

function buildSolidMesh(solid: Math3DSolidSpec): RawSolidMesh {
  const ox = solid.x ?? 0;
  const oy = solid.y ?? 0;
  const oz = solid.z ?? 0;
  const s = solid.size ?? 3;

  const translate = (pts: [number, number, number][]): [number, number, number][] =>
    pts.map(([x, y, z]) => [x + ox, y + oy, z + oz]);

  if (solid.kind === "polyhedron" && solid.vertices && solid.faces) {
    return {
      vertices: translate(solid.vertices),
      faces: solid.faces,
    };
  }

  if (solid.kind === "cube" || solid.kind === "cuboid") {
    const hx = (solid.dx ?? s) / 2;
    const hy = (solid.dy ?? s) / 2;
    const hz = (solid.dz ?? s) / 2;
    return {
      vertices: translate([
        [-hx, -hy, -hz],
        [hx, -hy, -hz],
        [hx, hy, -hz],
        [-hx, hy, -hz],
        [-hx, -hy, hz],
        [hx, -hy, hz],
        [hx, hy, hz],
        [-hx, hy, hz],
      ]),
      faces: [
        [0, 3, 2, 1], // bottom
        [4, 5, 6, 7], // top
        [0, 1, 5, 4], // front
        [1, 2, 6, 5], // right
        [2, 3, 7, 6], // back
        [3, 0, 4, 7], // left
      ],
    };
  }

  if (solid.kind === "tetrahedron") {
    const r = solid.radius ?? s * 0.65;
    const h = r * Math.sqrt(2 / 3) * 1.4;
    const baseZ = -h / 3;
    const topZ = (2 * h) / 3;
    const verts: [number, number, number][] = [];
    for (let i = 0; i < 3; i++) {
      const a = (i * 2 * Math.PI) / 3;
      verts.push([r * Math.cos(a), r * Math.sin(a), baseZ]);
    }
    verts.push([0, 0, topZ]);
    return {
      vertices: translate(verts),
      faces: [
        [0, 2, 1],
        [0, 1, 3],
        [1, 2, 3],
        [2, 0, 3],
      ],
    };
  }

  if (solid.kind === "octahedron") {
    const r = solid.radius ?? s * 0.7;
    return {
      vertices: translate([
        [r, 0, 0],
        [0, r, 0],
        [-r, 0, 0],
        [0, -r, 0],
        [0, 0, r],
        [0, 0, -r],
      ]),
      faces: [
        [0, 1, 4],
        [1, 2, 4],
        [2, 3, 4],
        [3, 0, 4],
        [1, 0, 5],
        [2, 1, 5],
        [3, 2, 5],
        [0, 3, 5],
      ],
    };
  }

  if (solid.kind === "pyramid") {
    const sides = solid.sides ?? 4;
    const r = solid.radius ?? s * 0.65;
    const h = solid.height ?? s * 1.1;
    const baseZ = -h / 2;
    const apexZ = h / 2;
    const verts: [number, number, number][] = [];
    const offset = sides === 4 ? Math.PI / 4 : 0;
    for (let i = 0; i < sides; i++) {
      const a = offset + (i * 2 * Math.PI) / sides;
      verts.push([r * Math.cos(a), r * Math.sin(a), baseZ]);
    }
    verts.push([0, 0, apexZ]);
    const apexIdx = sides;
    const faces: number[][] = [
      Array.from({ length: sides }, (_, i) => sides - 1 - i),
    ];
    for (let i = 0; i < sides; i++) {
      faces.push([i, (i + 1) % sides, apexIdx]);
    }
    return { vertices: translate(verts), faces };
  }

  if (solid.kind === "prism" || solid.kind === "cylinder") {
    const sides =
      solid.kind === "cylinder"
        ? solid.segments ?? 18
        : solid.sides ?? 6;
    const r = solid.radius ?? s * 0.55;
    const h = solid.height ?? s * 1.1;
    const zBot = -h / 2;
    const zTop = h / 2;
    const verts: [number, number, number][] = [];
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 * Math.PI) / sides;
      verts.push([r * Math.cos(a), r * Math.sin(a), zBot]);
    }
    for (let i = 0; i < sides; i++) {
      const a = (i * 2 * Math.PI) / sides;
      verts.push([r * Math.cos(a), r * Math.sin(a), zTop]);
    }
    const faces: number[][] = [
      Array.from({ length: sides }, (_, i) => sides - 1 - i),
      Array.from({ length: sides }, (_, i) => sides + i),
    ];
    for (let i = 0; i < sides; i++) {
      const next = (i + 1) % sides;
      faces.push([i, next, sides + next, sides + i]);
    }
    return { vertices: translate(verts), faces };
  }

  if (solid.kind === "cone") {
    const segs = solid.segments ?? 18;
    const r = solid.radius ?? s * 0.6;
    const h = solid.height ?? s * 1.2;
    const zBot = -h / 2;
    const zTop = h / 2;
    const verts: [number, number, number][] = [];
    for (let i = 0; i < segs; i++) {
      const a = (i * 2 * Math.PI) / segs;
      verts.push([r * Math.cos(a), r * Math.sin(a), zBot]);
    }
    verts.push([0, 0, zTop]);
    const apexIdx = segs;
    const faces: number[][] = [
      Array.from({ length: segs }, (_, i) => segs - 1 - i),
    ];
    for (let i = 0; i < segs; i++) {
      faces.push([i, (i + 1) % segs, apexIdx]);
    }
    return { vertices: translate(verts), faces };
  }

  // Sphere (UV latitude/longitude quad mesh)
  const r = solid.radius ?? s * 0.65;
  const latSteps = Math.max(6, Math.min(14, solid.segments ? Math.round(solid.segments / 2) : 8));
  const lonSteps = Math.max(10, Math.min(24, solid.segments ?? 14));
  const verts: [number, number, number][] = [];
  for (let lat = 0; lat <= latSteps; lat++) {
    const phi = -Math.PI / 2 + (lat * Math.PI) / latSteps;
    const cosPhi = Math.cos(phi);
    const sinPhi = Math.sin(phi);
    for (let lon = 0; lon < lonSteps; lon++) {
      const theta = (lon * 2 * Math.PI) / lonSteps;
      verts.push([
        r * cosPhi * Math.cos(theta),
        r * cosPhi * Math.sin(theta),
        r * sinPhi,
      ]);
    }
  }
  const faces: number[][] = [];
  for (let lat = 0; lat < latSteps; lat++) {
    for (let lon = 0; lon < lonSteps; lon++) {
      const nextLon = (lon + 1) % lonSteps;
      const a = lat * lonSteps + lon;
      const b = lat * lonSteps + nextLon;
      const c = (lat + 1) * lonSteps + nextLon;
      const d = (lat + 1) * lonSteps + lon;
      faces.push([a, b, c, d]);
    }
  }
  return { vertices: translate(verts), faces };
}

function sample3DSurfaceMesh(sf: Math3DSurfaceSpec) {
  const compiled = safeCompile(sf.zExpr);
  if (!compiled) return null;
  const steps = sf.steps ?? 14;
  const verts: [number, number, number | null][] = [];
  for (let iy = 0; iy <= steps; iy++) {
    const y = sf.yMin + ((sf.yMax - sf.yMin) * iy) / steps;
    for (let ix = 0; ix <= steps; ix++) {
      const x = sf.xMin + ((sf.xMax - sf.xMin) * ix) / steps;
      const z = safeEvalNumber(compiled, { x, y });
      verts.push([x, y, z]);
    }
  }
  return { steps, verts };
}

function sample3DCurvePoints(c: Math3DCurveSpec): [number, number, number][] {
  const cx = safeCompile(c.xExpr);
  const cy = safeCompile(c.yExpr);
  const cz = safeCompile(c.zExpr);
  if (!cx || !cy || !cz) return [];
  const steps = 180;
  const pts: [number, number, number][] = [];
  for (let i = 0; i <= steps; i++) {
    const t = c.tMin + ((c.tMax - c.tMin) * i) / steps;
    const x = safeEvalNumber(cx, { t });
    const y = safeEvalNumber(cy, { t });
    const z = safeEvalNumber(cz, { t });
    if (x !== null && y !== null && z !== null) {
      pts.push([x, y, z]);
    }
  }
  return pts;
}

export function projectMathScene3D(
  scene: MathScene3DSpec,
  canvasXMin: number,
  canvasXMax: number,
  canvasYMin: number,
  canvasYMax: number,
  azimuthOverride?: number,
  elevationOverride?: number
): Projected3DScene {
  const azimuthDeg = azimuthOverride ?? scene.azimuthDeg ?? 36;
  const elevationDeg = elevationOverride ?? scene.elevationDeg ?? 24;
  const perspective = scene.perspective ?? 0.08;
  const centerX = scene.centerX ?? (canvasXMin + canvasXMax) / 2;
  const centerY = scene.centerY ?? (canvasYMin + canvasYMax) / 2;

  const rotMat = buildRotationMatrix3D(azimuthDeg, elevationDeg);

  // Auto-scale 3D scene if scale was not explicitly specified so solids/surfaces fit cleanly
  let scale = scene.scale ?? 1;
  if (scene.scale === undefined) {
    const sampleCamPoints: [number, number, number][] = [];
    for (const solid of scene.solids) {
      const mesh = buildSolidMesh(solid);
      mesh.vertices.forEach((v) =>
        sampleCamPoints.push(rotatePointWithMatrix(v, rotMat))
      );
    }
    for (const l3 of scene.lines3d) {
      sampleCamPoints.push(rotatePointWithMatrix(l3.from, rotMat));
      sampleCamPoints.push(rotatePointWithMatrix(l3.to, rotMat));
    }
    for (const pt3 of scene.points3d) {
      sampleCamPoints.push(
        rotatePointWithMatrix([pt3.x, pt3.y, pt3.z], rotMat)
      );
    }
    if (sampleCamPoints.length > 0) {
      let maxHalfX = 0;
      let maxHalfY = 0;
      for (const cam of sampleCamPoints) {
        const p = projectCameraPoint(cam, perspective, 0, 0, 1);
        maxHalfX = Math.max(maxHalfX, Math.abs(p.x));
        maxHalfY = Math.max(maxHalfY, Math.abs(p.y));
      }
      const xHalfSpan = (canvasXMax - canvasXMin) * 0.36;
      const yHalfSpan = (canvasYMax - canvasYMin) * 0.36;
      if (maxHalfX > 1e-4 && maxHalfY > 1e-4) {
        const fitScale = Math.min(xHalfSpan / maxHalfX, yHalfSpan / maxHalfY);
        if (fitScale < 0.85 || fitScale > 1.8) {
          scale = Math.max(0.25, Math.min(6, fitScale));
        }
      }
    }
  }

  const lightDir = [0.45, -0.55, 0.7];
  const lightLen = Math.hypot(lightDir[0], lightDir[1], lightDir[2]);

  const faces: ProjectedFace3D[] = [];
  const edges: ProjectedEdge3D[] = [];
  const curves: ProjectedCurve3D[] = [];
  const points: ProjectedPoint3D[] = [];
  const axes: ProjectedEdge3D[] = [];

  // 1. 3D Axes
  if (scene.showAxes !== false) {
    const L = scene.axisLength ?? 5;
    const axisSpecs: Array<{
      from: [number, number, number];
      to: [number, number, number];
      color: string;
      label: string;
    }> = [
      { from: [-L * 0.4, 0, 0], to: [L, 0, 0], color: "#DC2626", label: scene.xLabel || "x" },
      { from: [0, -L * 0.4, 0], to: [0, L, 0], color: "#059669", label: scene.yLabel || "y" },
      { from: [0, 0, -L * 0.4], to: [0, 0, L], color: "#0284C7", label: scene.zLabel || "z" },
    ];
    for (const ax of axisSpecs) {
      const c1 = rotatePointWithMatrix(ax.from, rotMat);
      const c2 = rotatePointWithMatrix(ax.to, rotMat);
      const p1 = projectCameraPoint(c1, perspective, centerX, centerY, scale);
      const p2 = projectCameraPoint(c2, perspective, centerX, centerY, scale);
      axes.push({
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        color: ax.color,
        strokeWidth: 1.5,
        dashed: false,
        arrowEnd: true,
        depth: (p1.depth + p2.depth) / 2,
        label: ax.label,
      });
    }
  }

  // 2. 3D Solids
  for (const solid of scene.solids) {
    const mesh = buildSolidMesh(solid);
    const camVerts = mesh.vertices.map((v) => rotatePointWithMatrix(v, rotMat));
    const projVerts = camVerts.map((c) =>
      projectCameraPoint(c, perspective, centerX, centerY, scale)
    );

    const edgeMap = new Map<
      string,
      { a: number; b: number; frontCount: number; backCount: number }
    >();

    for (const faceIdx of mesh.faces) {
      if (faceIdx.length < 3) continue;
      const a = camVerts[faceIdx[0]];
      const b = camVerts[faceIdx[1]];
      const c = camVerts[faceIdx[2]];
      if (!a || !b || !c) continue;

      const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
      const ac = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
      // Cross product normal in camera space
      const nx = ab[1] * ac[2] - ab[2] * ac[1];
      const ny = ab[2] * ac[0] - ab[0] * ac[2];
      const nz = ab[0] * ac[1] - ab[1] * ac[0];
      const nLen = Math.hypot(nx, ny, nz) || 1;
      // Camera looks along +camZ (left-handed cam [x, up, depth]): outward front faces have nz >= 0
      const isFront = nz >= 0;

      for (let i = 0; i < faceIdx.length; i++) {
        const u = faceIdx[i];
        const v = faceIdx[(i + 1) % faceIdx.length];
        const key = u < v ? `${u}-${v}` : `${v}-${u}`;
        const existing = edgeMap.get(key) || {
          a: u,
          b: v,
          frontCount: 0,
          backCount: 0,
        };
        if (isFront) existing.frontCount += 1;
        else existing.backCount += 1;
        edgeMap.set(key, existing);
      }

      const avgDepth =
        faceIdx.reduce((sum, idx) => sum + (projVerts[idx]?.depth ?? 0), 0) /
        faceIdx.length;

      if (!solid.wireframe) {
        const dotLight =
          (nx * lightDir[0] + ny * lightDir[1] + nz * lightDir[2]) /
          (nLen * lightLen);
        const intensity = Math.max(0, Math.min(1, (dotLight + 1) * 0.5));
        const faceColor = solid.fill
          ? shadeColorWithIntensity(solid.fill, intensity)
          : "#FFFFFF";
        faces.push({
          points: faceIdx.map((idx) => ({
            x: projVerts[idx].x,
            y: projVerts[idx].y,
          })),
          fill: faceColor,
          opacity: 1,
          stroke: "none",
          strokeWidth: 0,
          depth: avgDepth,
          wireframe: false,
        });
      }
    }

    const isDenseMesh =
      solid.kind === "sphere" || solid.kind === "cylinder" || solid.kind === "cone";

    edgeMap.forEach((e) => {
      const p1 = projVerts[e.a];
      const p2 = projVerts[e.b];
      if (!p1 || !p2) return;
      const onlyBack = e.frontCount === 0 && e.backCount > 0;
      if (onlyBack && solid.showHiddenEdges === false) return;
      // For smooth curved meshes (sphere/cone/cylinder), soften internal back edges slightly
      if (isDenseMesh && onlyBack && !solid.wireframe) return;
      edges.push({
        x1: p1.x,
        y1: p1.y,
        x2: p2.x,
        y2: p2.y,
        color: solid.color,
        strokeWidth: isDenseMesh ? 1.15 : onlyBack ? 1.4 : 2.1,
        dashed: onlyBack && solid.showHiddenEdges !== false,
        depth: (p1.depth + p2.depth) / 2,
      });
    });

    if (solid.showVertices) {
      projVerts.forEach((pv) => {
        points.push({
          x: pv.x,
          y: pv.y,
          color: solid.color,
          depth: pv.depth,
        });
      });
    }

    if (solid.label) {
      const cCenter = rotatePointWithMatrix(
        [solid.x ?? 0, solid.y ?? 0, (solid.z ?? 0) + (solid.height ?? solid.size ?? 2) * 0.65],
        rotMat
      );
      const pCenter = projectCameraPoint(
        cCenter,
        perspective,
        centerX,
        centerY,
        scale
      );
      points.push({
        x: pCenter.x,
        y: pCenter.y,
        color: solid.color,
        depth: pCenter.depth + 5,
        label: solid.label,
      });
    }
  }

  // 3. 3D Surfaces z = f(x, y)
  for (const sf of scene.surfaces3d) {
    const mesh = sample3DSurfaceMesh(sf);
    if (!mesh) continue;
    const { steps, verts } = mesh;
    const stride = steps + 1;
    const proj: (Projected2D | null)[] = verts.map((v) => {
      if (v[2] === null) return null;
      const cam = rotatePointWithMatrix([v[0], v[1], v[2]], rotMat);
      return projectCameraPoint(cam, perspective, centerX, centerY, scale);
    });

    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const v of verts) {
      if (v[2] !== null) {
        if (v[2] < minZ) minZ = v[2];
        if (v[2] > maxZ) maxZ = v[2];
      }
    }
    const zSpan = Math.max(1e-6, maxZ - minZ);

    for (let iy = 0; iy < steps; iy++) {
      for (let ix = 0; ix < steps; ix++) {
        const i0 = iy * stride + ix;
        const i1 = i0 + 1;
        const i2 = i0 + stride + 1;
        const i3 = i0 + stride;
        const p0 = proj[i0];
        const p1 = proj[i1];
        const p2 = proj[i2];
        const p3 = proj[i3];
        if (!p0 || !p1 || !p2 || !p3) continue;
        const avgZ =
          ((verts[i0][2] ?? 0) +
            (verts[i1][2] ?? 0) +
            (verts[i2][2] ?? 0) +
            (verts[i3][2] ?? 0)) /
          4;
        const t = (avgZ - minZ) / zSpan;
        faces.push({
          points: [
            { x: p0.x, y: p0.y },
            { x: p1.x, y: p1.y },
            { x: p2.x, y: p2.y },
            { x: p3.x, y: p3.y },
          ],
          fill: sf.fill
            ? shadeColorWithIntensity(sf.fill, 0.35 + t * 0.65)
            : shadeColorWithIntensity(sf.color, 0.4 + t * 0.6),
          opacity: 1,
          stroke: sf.color,
          strokeWidth: 0.9,
          depth: (p0.depth + p1.depth + p2.depth + p3.depth) / 4,
          wireframe: false,
        });
      }
    }
  }

  // 4. 3D Parametric Curves
  for (const c3 of scene.curves3d) {
    const rawPts = sample3DCurvePoints(c3);
    if (rawPts.length < 2) continue;
    const projectedPts = rawPts.map((pt) => {
      const cam = rotatePointWithMatrix(pt, rotMat);
      return projectCameraPoint(cam, perspective, centerX, centerY, scale);
    });
    const avgDepth =
      projectedPts.reduce((s, p) => s + p.depth, 0) / projectedPts.length;
    curves.push({
      points: projectedPts.map((p) => ({ x: p.x, y: p.y })),
      color: c3.color,
      strokeWidth: c3.strokeWidth ?? 2.4,
      dashed: Boolean(c3.dashed),
      depth: avgDepth,
      label: c3.label,
    });
  }

  // 5. 3D Lines & Vectors
  for (const l3 of scene.lines3d) {
    const c1 = rotatePointWithMatrix(l3.from, rotMat);
    const c2 = rotatePointWithMatrix(l3.to, rotMat);
    const p1 = projectCameraPoint(c1, perspective, centerX, centerY, scale);
    const p2 = projectCameraPoint(c2, perspective, centerX, centerY, scale);
    edges.push({
      x1: p1.x,
      y1: p1.y,
      x2: p2.x,
      y2: p2.y,
      color: l3.color,
      strokeWidth: l3.strokeWidth ?? 2.2,
      dashed: Boolean(l3.dashed),
      arrowStart: l3.arrowStart,
      arrowEnd: l3.arrowEnd,
      depth: (p1.depth + p2.depth) / 2,
      label: l3.label,
    });
  }

  // 6. 3D Points
  for (const pt3 of scene.points3d) {
    const cam = rotatePointWithMatrix([pt3.x, pt3.y, pt3.z], rotMat);
    const p = projectCameraPoint(cam, perspective, centerX, centerY, scale);
    points.push({
      x: p.x,
      y: p.y,
      color: pt3.color,
      depth: p.depth,
      label: pt3.label,
    });
  }

  // Painter's sort (back to front: smaller/more-negative depth first depending on view matrix;
  // In our view matrix, cam[2] = cosEl*y' - sinEl*z', so smaller cam[2] is closer? Wait:
  // Actually viewer sits along -y' / +z' -> rotated camera Z+ points into screen!
  // Let's verify: at az=0, el=0 -> cam = [x, z, y]. Viewer is looking toward +y, so smaller cam[2] (negative y) is CLOSER to viewer, larger cam[2] is FARTHER!
  // Therefore, painter's algorithm renders FARTHEST (largest depth) FIRST, CLOSEST (smallest depth) LAST!)
  faces.sort((a, b) => b.depth - a.depth);
  edges.sort((a, b) => b.depth - a.depth);
  curves.sort((a, b) => b.depth - a.depth);
  points.sort((a, b) => b.depth - a.depth);

  return { faces, edges, curves, points, axes };
}
