/**
 * Fields that make any 2D item "live":
 * - step / untilStep: show the item only while the teaching step is in range
 * - bind: ["field=expr", ...] re-computes numeric fields every frame from
 *   slider parameters and the animation clock T (e.g. "x=v*cos(a)*T").
 */
export interface MathDynamicFields {
  step?: number;
  untilStep?: number;
  bind?: string[];
}

export interface MathParamSpec {
  name: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
}

export interface MathAnimationSpec {
  durationSec: number;
  tMin: number;
  tMax: number;
  loop: boolean;
  autoplay: boolean;
}

export interface MathStepSpec {
  title: string;
  description?: string;
}

export interface MathReadoutSpec {
  label: string;
  expr: string;
  unit?: string;
  decimals: number;
}

export type MathGridMode = "invisible" | "faint" | "axes";
export type MathCanvasHeight = "compact" | "standard" | "tall";
export type MathFillPattern = "solid" | "hatched" | "dots" | "crosshatch";
export type MathFunctionKind = "cartesian" | "parametric" | "polar";

export interface MathFunctionSpec extends MathDynamicFields {
  kind?: MathFunctionKind;
  expr: string;
  xExpr?: string;
  yExpr?: string;
  rExpr?: string;
  xMin?: number;
  xMax?: number;
  tMin?: number;
  tMax?: number;
  color: string;
  dashed?: boolean;
  strokeWidth?: number;
  fillToY?: number;
  fillToExpr?: string;
  fillColor?: string;
  fillPattern?: MathFillPattern;
  fillOpacity?: number;
  label?: string;
}

export interface MathCurvePoint {
  x: number;
  y: number;
}

export interface MathCurveSpec extends MathDynamicFields {
  points: MathCurvePoint[];
  smooth?: boolean;
  closed?: boolean;
  color: string;
  fill?: string;
  fillOpacity?: number;
  fillPattern?: MathFillPattern;
  dashed?: boolean;
  strokeWidth?: number;
  arrowStart?: boolean;
  arrowEnd?: boolean;
  showAngles?: boolean;
  showVertices?: boolean;
  label?: string;
}

export interface MathLineSpec extends MathDynamicFields {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  color: string;
  strokeWidth?: number;
  dashed?: boolean;
  arrowStart?: boolean;
  arrowEnd?: boolean;
  label?: string;
}

export interface MathShapeSpec extends MathDynamicFields {
  type: "circle" | "rect" | "ellipse" | "polygon" | "regularPolygon" | "sector";
  x: number;
  y: number;
  r?: number;
  rx?: number;
  ry?: number;
  width?: number;
  height?: number;
  cornerRadius?: number;
  sides?: number;
  rotationDeg?: number;
  startAngleDeg?: number;
  endAngleDeg?: number;
  points?: MathCurvePoint[];
  color: string;
  fill?: string;
  fillOpacity?: number;
  fillPattern?: MathFillPattern;
  dashed?: boolean;
  strokeWidth?: number;
  showAngles?: boolean;
  label?: string;
}

export interface MathPointSpec extends MathDynamicFields {
  x: number;
  y: number;
  color: string;
  style?: "filled" | "hollow";
  radius?: number;
  label?: string;
}

export interface MathAnnotationSpec extends MathDynamicFields {
  x: number;
  y: number;
  content: string;
  isLatex?: boolean;
  color: string;
  fontSize?: "sm" | "md" | "lg";
  align?: "center" | "left" | "right";
  background?: boolean;
  showAnchorDot?: boolean;
  dotColor?: string;
}

export interface MathAngleSpec extends MathDynamicFields {
  vertex: MathCurvePoint;
  p1?: MathCurvePoint;
  p2?: MathCurvePoint;
  startAngleDeg?: number;
  endAngleDeg?: number;
  radius?: number;
  color: string;
  fill?: string;
  fillOpacity?: number;
  label?: string;
  showDegrees?: boolean;
  rightAngleSquare?: boolean;
  reflex?: boolean;
}

export interface MathBoardCellSpec {
  row: number;
  col: number;
  fill?: string;
  text?: string;
  textColor?: string;
  bold?: boolean;
  highlight?: string;
}

export interface MathBoardSpec extends MathDynamicFields {
  x: number;
  y: number;
  width: number;
  height: number;
  rows: number;
  cols: number;
  style?: "grid" | "table" | "matrix" | "checker";
  headerRow?: boolean;
  headerFill?: string;
  headerTextColor?: string;
  striped?: boolean;
  lightColor?: string;
  darkColor?: string;
  borderColor?: string;
  gridLineColor?: string;
  showCoordinates?: boolean;
  rowLabels?: string[];
  colLabels?: string[];
  cells?: MathBoardCellSpec[];
  label?: string;
}

export type Math3DSolidKind =
  | "cube"
  | "cuboid"
  | "pyramid"
  | "prism"
  | "cone"
  | "cylinder"
  | "sphere"
  | "tetrahedron"
  | "octahedron"
  | "polyhedron";

export interface Math3DSolidSpec {
  kind: Math3DSolidKind;
  x?: number;
  y?: number;
  z?: number;
  size?: number;
  dx?: number;
  dy?: number;
  dz?: number;
  radius?: number;
  height?: number;
  sides?: number;
  segments?: number;
  vertices?: [number, number, number][];
  faces?: number[][];
  color: string;
  fill?: string;
  opacity?: number;
  wireframe?: boolean;
  showHiddenEdges?: boolean;
  showVertices?: boolean;
  label?: string;
}

export interface Math3DLineSpec {
  from: [number, number, number];
  to: [number, number, number];
  color: string;
  strokeWidth?: number;
  dashed?: boolean;
  arrowStart?: boolean;
  arrowEnd?: boolean;
  label?: string;
}

export interface Math3DCurveSpec {
  xExpr: string;
  yExpr: string;
  zExpr: string;
  tMin: number;
  tMax: number;
  color: string;
  strokeWidth?: number;
  dashed?: boolean;
  label?: string;
}

export interface Math3DSurfaceSpec {
  zExpr: string;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  steps?: number;
  color: string;
  fill?: string;
  opacity?: number;
  label?: string;
}

export interface Math3DPointSpec {
  x: number;
  y: number;
  z: number;
  color: string;
  label?: string;
}

export interface MathScene3DSpec {
  azimuthDeg?: number;
  elevationDeg?: number;
  perspective?: number;
  showAxes?: boolean;
  axisLength?: number;
  xLabel?: string;
  yLabel?: string;
  zLabel?: string;
  centerX?: number;
  centerY?: number;
  scale?: number;
  solids: Math3DSolidSpec[];
  lines3d: Math3DLineSpec[];
  curves3d: Math3DCurveSpec[];
  surfaces3d: Math3DSurfaceSpec[];
  points3d: Math3DPointSpec[];
}

export interface MathCanvasData {
  id: string;
  title: string;
  subject?: string;
  gridMode: MathGridMode;
  canvasHeight: MathCanvasHeight;
  equalAspect?: boolean;
  backgroundColor?: string;
  showAnnotationDots?: boolean;
  xMin: number;
  xMax: number;
  yMin: number;
  yMax: number;
  xStep?: number;
  yStep?: number;
  xLabel?: string;
  yLabel?: string;
  functions: MathFunctionSpec[];
  curves: MathCurveSpec[];
  lines: MathLineSpec[];
  shapes: MathShapeSpec[];
  points: MathPointSpec[];
  annotations: MathAnnotationSpec[];
  angles?: MathAngleSpec[];
  boards?: MathBoardSpec[];
  scene3d?: MathScene3DSpec;
  params?: MathParamSpec[];
  animation?: MathAnimationSpec;
  steps?: MathStepSpec[];
  readouts?: MathReadoutSpec[];
  summary?: string;
}

const EMOJI_STRIP_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)|[\u{1F1E6}-\u{1F1FF}]|[\u2600-\u27BF]\uFE0F?|\d\uFE0F?\u20E3|\uFE0F/gu;

function cleanText(val: unknown, fallback = ""): string {
  if (typeof val === "number") {
    return Number.isFinite(val) ? String(val) : fallback;
  }
  if (typeof val === "boolean") {
    return String(val);
  }
  if (typeof val !== "string") return fallback;
  return val.replace(EMOJI_STRIP_REGEX, "").trim() || fallback;
}

const CSS_COLOR_NAME_ALIASES: Record<string, string> = {
  ink: "#1F1E1D",
  slate: "#475569",
  azure: "#0284C7",
  emerald: "#059669",
  amber: "#D97706",
};

const SAFE_CSS_COLOR_TOKEN = /^[a-zA-Z]{3,24}$/;
const SAFE_HEX_COLOR = /^#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;
const SAFE_FUNC_COLOR =
  /^(?:rgba?|hsla?|oklch|oklab|lab|lch)\(\s*[-+0-9.%\s,/deg rad turn]+\)$/i;

export function cleanColor(val: unknown, fallback = "#1F1E1D"): string {
  if (typeof val !== "string") return fallback;
  const trimmed = val.trim();
  if (!trimmed) return fallback;
  const lower = trimmed.toLowerCase();
  if (lower === "none") return "none";
  if (lower === "transparent") return fallback;

  // Strip alpha from #RGBA or #RRGGBBAA so every color is 100% solid opaque
  if (SAFE_HEX_COLOR.test(trimmed)) {
    if (trimmed.length === 5) return trimmed.slice(0, 4);
    if (trimmed.length === 9) return trimmed.slice(0, 7);
    return trimmed;
  }

  // Strip alpha from rgba(...), hsla(...), or modern CSS color(... / alpha)
  if (SAFE_FUNC_COLOR.test(trimmed)) {
    const rgbaMatch =
      /^rgba\(\s*([-+0-9.%]+)\s*,\s*([-+0-9.%]+)\s*,\s*([-+0-9.%]+)\s*,\s*[-+0-9.%]+\s*\)$/i.exec(
        trimmed
      );
    if (rgbaMatch) {
      return `rgb(${rgbaMatch[1]}, ${rgbaMatch[2]}, ${rgbaMatch[3]})`;
    }
    const hslaMatch =
      /^hsla\(\s*([-+0-9.deg rad turn]+)\s*,\s*([-+0-9.%]+)\s*,\s*([-+0-9.%]+)\s*,\s*[-+0-9.%]+\s*\)$/i.exec(
        trimmed
      );
    if (hslaMatch) {
      return `hsl(${hslaMatch[1]}, ${hslaMatch[2]}, ${hslaMatch[3]})`;
    }
    return trimmed.replace(/\s*\/\s*[-+0-9.%]+\s*\)$/, ")");
  }

  if (CSS_COLOR_NAME_ALIASES[lower]) return CSS_COLOR_NAME_ALIASES[lower];
  if (SAFE_CSS_COLOR_TOKEN.test(lower)) return lower;
  return fallback;
}

function toFiniteNumber(val: unknown): number | null {
  if (typeof val === "number" && Number.isFinite(val)) return val;
  if (typeof val === "string" && val.trim() !== "") {
    const n = Number(val);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function forceOpaqueOpacity(): number {
  return 1;
}

function cleanPattern(val: unknown): MathFillPattern | undefined {
  if (
    val === "solid" ||
    val === "hatched" ||
    val === "dots" ||
    val === "crosshatch"
  ) {
    return val;
  }
  return undefined;
}

function computeNiceStep(span: number): number {
  if (span <= 0) return 1;
  const rough = span / 8;
  const pow10 = Math.pow(10, Math.floor(Math.log10(rough)));
  const fraction = rough / pow10;
  if (fraction <= 1.2) return 1 * pow10;
  if (fraction <= 2.5) return 2 * pow10;
  if (fraction <= 5.5) return 5 * pow10;
  return 10 * pow10;
}

function parseTuple3(val: unknown): [number, number, number] | null {
  if (Array.isArray(val) && val.length >= 3) {
    const x = toFiniteNumber(val[0]);
    const y = toFiniteNumber(val[1]);
    const z = toFiniteNumber(val[2]);
    if (x !== null && y !== null && z !== null) return [x, y, z];
  } else if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    const x = toFiniteNumber(obj.x);
    const y = toFiniteNumber(obj.y);
    const z = toFiniteNumber(obj.z);
    if (x !== null && y !== null && z !== null) return [x, y, z];
  }
  return null;
}

function parsePoint2(val: unknown): MathCurvePoint | null {
  if (Array.isArray(val) && val.length >= 2) {
    const x = toFiniteNumber(val[0]);
    const y = toFiniteNumber(val[1]);
    if (x !== null && y !== null) return { x, y };
  } else if (val && typeof val === "object") {
    const obj = val as Record<string, unknown>;
    const x = toFiniteNumber(obj.x);
    const y = toFiniteNumber(obj.y);
    if (x !== null && y !== null) return { x, y };
  }
  return null;
}

const VALID_SOLID_KINDS = new Set<Math3DSolidKind>([
  "cube",
  "cuboid",
  "pyramid",
  "prism",
  "cone",
  "cylinder",
  "sphere",
  "tetrahedron",
  "octahedron",
  "polyhedron",
]);

const MAX_EXPR_LENGTH = 200;
const MAX_BIND_PER_ITEM = 8;

const RESERVED_PARAM_NAMES = new Set(
  [
    "x","y","z","t","T","theta","pi","PI","e","E","i","Infinity","NaN",
    "true","false","null","undefined","sin","cos","tan","asin","acos","atan","atan2",
    "sinh","cosh","tanh","sqrt","cbrt","abs","log","log10","log2","exp","pow","min",
    "max","sum","mean","mod","floor","ceil","round","sign","fix","gcd","lcm","det",
    "inv","dot","cross","norm","size","map","filter","sort","range","number","string",
    "boolean","matrix","unit","to","in","and","or","not","xor","end","function","if",
    "else","import","createUnit","evaluate","parse","compile","simplify","derivative",
  ]
);

export function isValidParamName(name: string): boolean {
  return /^[A-Za-z][A-Za-z0-9_]{0,11}$/.test(name) && !RESERVED_PARAM_NAMES.has(name);
}

function extractDyn(obj: Record<string, unknown>): MathDynamicFields {
  const out: MathDynamicFields = {};
  const step = toFiniteNumber(obj.step);
  if (step !== null && step >= 1) out.step = Math.min(50, Math.round(step));
  const untilStep = toFiniteNumber(obj.untilStep);
  if (untilStep !== null && untilStep >= 1) {
    out.untilStep = Math.min(51, Math.round(untilStep));
  }
  if (Array.isArray(obj.bind)) {
    const bind = obj.bind
      .filter((b): b is string => typeof b === "string")
      .map((b) => b.trim())
      .filter((b) => b.length <= MAX_EXPR_LENGTH && /^[A-Za-z0-9_.]+\s*=[^=]/.test(b))
      .slice(0, MAX_BIND_PER_ITEM);
    if (bind.length > 0) out.bind = bind;
  }
  return out;
}

function normalizeParams(raw: unknown): MathParamSpec[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MathParamSpec[] = [];
  const seen = new Set<string>();
  for (const p of raw.slice(0, 6)) {
    if (!p || typeof p !== "object") continue;
    const o = p as Record<string, unknown>;
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (!isValidParamName(name) || seen.has(name)) continue;
    const min = toFiniteNumber(o.min) ?? 0;
    let max = toFiniteNumber(o.max) ?? min + 10;
    if (max <= min) max = min + 1;
    const rawStep = toFiniteNumber(o.step);
    const step = rawStep && rawStep > 0 ? rawStep : (max - min) / 100;
    const value = Math.min(max, Math.max(min, toFiniteNumber(o.value) ?? min));
    seen.add(name);
    out.push({
      name,
      label: cleanText(o.label, name),
      min,
      max,
      step,
      value,
      ...(cleanText(o.unit) ? { unit: cleanText(o.unit) } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeAnimation(raw: unknown): MathAnimationSpec | undefined {
  if (!raw) return undefined;
  const o = (typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const tMin = toFiniteNumber(o.tMin) ?? 0;
  let tMax = toFiniteNumber(o.tMax) ?? tMin + 10;
  if (tMax <= tMin) tMax = tMin + 10;
  return {
    durationSec: Math.max(1, Math.min(60, toFiniteNumber(o.durationSec) ?? 6)),
    tMin,
    tMax,
    loop: o.loop !== false,
    autoplay: Boolean(o.autoplay),
  };
}

function normalizeSteps(raw: unknown): MathStepSpec[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MathStepSpec[] = [];
  for (const st of raw.slice(0, 12)) {
    if (!st || typeof st !== "object") continue;
    const o = st as Record<string, unknown>;
    const title = cleanText(o.title);
    const description = cleanText(o.description);
    if (!title && !description) continue;
    out.push({
      title: title || description.slice(0, 40),
      ...(description && title ? { description } : {}),
    });
  }
  return out.length > 0 ? out : undefined;
}

function normalizeReadouts(raw: unknown): MathReadoutSpec[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: MathReadoutSpec[] = [];
  for (const r of raw.slice(0, 6)) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const expr = cleanText(o.expr);
    const label = cleanText(o.label);
    if (!expr || !label || expr.length > MAX_EXPR_LENGTH) continue;
    out.push({
      label,
      expr,
      ...(cleanText(o.unit) ? { unit: cleanText(o.unit) } : {}),
      decimals: Math.max(0, Math.min(6, Math.round(toFiniteNumber(o.decimals) ?? 2))),
    });
  }
  return out.length > 0 ? out : undefined;
}

export function resolveBoardCells(
  board: MathBoardSpec
): Map<string, MathBoardCellSpec> {
  const map = new Map<string, MathBoardCellSpec>();
  if (board.cells) {
    for (const cell of board.cells) {
      const key = `${cell.row}-${cell.col}`;
      const existing = map.get(key);
      map.set(key, { ...existing, ...cell });
    }
  }
  return map;
}

export function normalizeMathCanvasToolArgs(
  rawArgs: unknown,
  idSeed: string
): MathCanvasData | null {
  if (!rawArgs || typeof rawArgs !== "object") return null;
  const args = rawArgs as Record<string, unknown>;

  const title = cleanText(args.title, "แบบจำลองกราฟและพิกัด");
  const subject = cleanText(args.subject);
  const summary = cleanText(args.summary);

  const rawGridMode =
    typeof args.gridMode === "string" ? args.gridMode.toLowerCase() : "";
  const gridMode: MathGridMode =
    rawGridMode === "invisible" || rawGridMode === "faint" || rawGridMode === "axes"
      ? rawGridMode
      : "axes";

  const rawHeight =
    typeof args.canvasHeight === "string" ? args.canvasHeight.toLowerCase() : "";
  const canvasHeight: MathCanvasHeight =
    rawHeight === "compact" || rawHeight === "tall" ? rawHeight : "standard";

  const backgroundColor = args.backgroundColor
    ? cleanColor(args.backgroundColor, "#FFFFFF")
    : undefined;
  const showAnnotationDots =
    args.showAnnotationDots === undefined ? true : Boolean(args.showAnnotationDots);

  const rawXMin = toFiniteNumber(args.xMin);
  const rawXMax = toFiniteNumber(args.xMax);
  const rawYMin = toFiniteNumber(args.yMin);
  const rawYMax = toFiniteNumber(args.yMax);

  let xMin = rawXMin ?? -10;
  let xMax = rawXMax ?? 10;
  let yMin = rawYMin ?? -10;
  let yMax = rawYMax ?? 10;

  const functions: MathFunctionSpec[] = [];
  if (Array.isArray(args.functions)) {
    for (const f of args.functions.slice(0, 24)) {
      if (!f || typeof f !== "object") continue;
      const obj = f as Record<string, unknown>;
      const rawKind =
        typeof obj.kind === "string" ? obj.kind.toLowerCase() : "cartesian";
      const kind: MathFunctionKind =
        rawKind === "parametric" || rawKind === "polar" ? rawKind : "cartesian";

      const expr = cleanText(obj.expr);
      const xExpr = cleanText(obj.xExpr);
      const yExpr = cleanText(obj.yExpr);
      const rExpr = cleanText(obj.rExpr);

      if (kind === "cartesian" && !expr) continue;
      if (kind === "parametric" && (!xExpr || !yExpr)) continue;
      if (kind === "polar" && !rExpr && !expr) continue;

      const fxMin = toFiniteNumber(obj.xMin) ?? undefined;
      const fxMax = toFiniteNumber(obj.xMax) ?? undefined;
      const tMin = toFiniteNumber(obj.tMin) ?? undefined;
      const tMax = toFiniteNumber(obj.tMax) ?? undefined;
      const fillToY = toFiniteNumber(obj.fillToY) ?? undefined;
      const fillToExpr = cleanText(obj.fillToExpr);
      const rawColor = obj.color ?? obj.stroke ?? obj.strokeColor;
      const rawFillColor = obj.fillColor ?? obj.fill;
      const fnFillPattern = cleanPattern(obj.fillPattern);

      functions.push({
        ...extractDyn(obj),
        kind,
        expr: expr || (kind === "polar" ? rExpr : `${xExpr};${yExpr}`),
        ...(xExpr ? { xExpr } : {}),
        ...(yExpr ? { yExpr } : {}),
        ...(rExpr ? { rExpr } : {}),
        ...(fxMin !== undefined ? { xMin: fxMin } : {}),
        ...(fxMax !== undefined ? { xMax: fxMax } : {}),
        ...(tMin !== undefined ? { tMin } : {}),
        ...(tMax !== undefined ? { tMax } : {}),
        color: cleanColor(rawColor, "#0284C7"),
        dashed: Boolean(obj.dashed),
        strokeWidth: toFiniteNumber(obj.strokeWidth) ?? 2.4,
        ...(fillToY !== undefined ? { fillToY } : {}),
        ...(fillToExpr ? { fillToExpr } : {}),
        ...(rawFillColor
          ? { fillColor: cleanColor(rawFillColor, "#BAE6FD") }
          : {}),
        ...(fnFillPattern ? { fillPattern: fnFillPattern } : {}),
        fillOpacity: forceOpaqueOpacity(),
        label: cleanText(obj.label) || undefined,
      });
    }
  }

  const curves: MathCurveSpec[] = [];
  if (Array.isArray(args.curves)) {
    for (const c of args.curves.slice(0, 60)) {
      if (!c || typeof c !== "object") continue;
      const obj = c as Record<string, unknown>;
      if (!Array.isArray(obj.points)) continue;
      const pts: MathCurvePoint[] = [];
      for (const pt of obj.points.slice(0, 500)) {
        const parsed = parsePoint2(pt);
        if (parsed) pts.push(parsed);
      }
      if (pts.length < 2) continue;
      const closed = Boolean(obj.closed);
      const smooth = obj.smooth !== false;
      const defaultShowAngles =
        closed && !smooth && pts.length >= 3 && pts.length <= 12;
      const rawColor = obj.color ?? obj.stroke ?? obj.strokeColor;
      const rawFill = obj.fill ?? obj.fillColor;
      curves.push({
        ...extractDyn(obj),
        points: pts,
        smooth,
        closed,
        color: cleanColor(rawColor, "#0284C7"),
        fill: rawFill ? cleanColor(rawFill, "#E0F2FE") : undefined,
        fillOpacity: forceOpaqueOpacity(),
        ...(cleanPattern(obj.fillPattern)
          ? { fillPattern: cleanPattern(obj.fillPattern) }
          : {}),
        dashed: Boolean(obj.dashed),
        strokeWidth: toFiniteNumber(obj.strokeWidth) ?? 2.2,
        arrowStart: Boolean(obj.arrowStart),
        arrowEnd: Boolean(obj.arrowEnd),
        showAngles:
          obj.showAngles !== undefined ? Boolean(obj.showAngles) : defaultShowAngles,
        showVertices: Boolean(obj.showVertices),
        label: cleanText(obj.label ?? obj.text ?? obj.content) || undefined,
      });
    }
  }

  const lines: MathLineSpec[] = [];
  if (Array.isArray(args.lines)) {
    for (const l of args.lines.slice(0, 200)) {
      if (!l || typeof l !== "object") continue;
      const obj = l as Record<string, unknown>;
      const x1 = toFiniteNumber(obj.x1);
      const y1 = toFiniteNumber(obj.y1);
      const x2 = toFiniteNumber(obj.x2);
      const y2 = toFiniteNumber(obj.y2);
      if (x1 === null || y1 === null || x2 === null || y2 === null) continue;
      const rawColor = obj.color ?? obj.stroke ?? obj.strokeColor;
      lines.push({
        ...extractDyn(obj),
        x1,
        y1,
        x2,
        y2,
        color: cleanColor(rawColor, "#1F1E1D"),
        strokeWidth: toFiniteNumber(obj.strokeWidth) ?? 2,
        dashed: Boolean(obj.dashed),
        arrowStart: Boolean(obj.arrowStart),
        arrowEnd: Boolean(obj.arrowEnd),
        label: cleanText(obj.label ?? obj.text ?? obj.content) || undefined,
      });
    }
  }

  const shapes: MathShapeSpec[] = [];
  if (Array.isArray(args.shapes)) {
    for (const s of args.shapes.slice(0, 120)) {
      if (!s || typeof s !== "object") continue;
      const obj = s as Record<string, unknown>;
      const rawType = typeof obj.type === "string" ? obj.type.trim() : "";
      const type: MathShapeSpec["type"] | null =
        rawType === "rect" ||
        rawType === "circle" ||
        rawType === "ellipse" ||
        rawType === "polygon" ||
        rawType === "regularPolygon" ||
        rawType === "sector"
          ? rawType
          : null;
      if (!type) continue;

      const rawColor = obj.color ?? obj.stroke ?? obj.strokeColor;
      const rawFill = obj.fill ?? obj.fillColor ?? obj.backgroundColor;
      const commonFill = rawFill
        ? cleanColor(rawFill, "#E0F2FE")
        : undefined;
      const common = {
        ...extractDyn(obj),
        color: cleanColor(rawColor, "#0284C7"),
        ...(commonFill ? { fill: commonFill } : {}),
        fillOpacity: forceOpaqueOpacity(),
        ...(cleanPattern(obj.fillPattern)
          ? { fillPattern: cleanPattern(obj.fillPattern) }
          : {}),
        dashed: Boolean(obj.dashed),
        strokeWidth: toFiniteNumber(obj.strokeWidth) ?? 2,
        label: cleanText(obj.label ?? obj.text ?? obj.content) || undefined,
      };

      if (type === "polygon") {
        if (!Array.isArray(obj.points)) continue;
        const pts: MathCurvePoint[] = [];
        for (const pt of obj.points.slice(0, 100)) {
          const parsed = parsePoint2(pt);
          if (parsed) pts.push(parsed);
        }
        if (pts.length < 3) continue;
        shapes.push({
          type: "polygon",
          x: pts[0].x,
          y: pts[0].y,
          points: pts,
          showAngles: obj.showAngles !== false,
          ...common,
        });
        continue;
      }

      const x = toFiniteNumber(obj.x) ?? 0;
      const y = toFiniteNumber(obj.y) ?? 0;

      if (type === "circle") {
        const r = toFiniteNumber(obj.r ?? obj.radius);
        if (!r || r <= 0) continue;
        shapes.push({ type: "circle", x, y, r, ...common });
      } else if (type === "sector") {
        const r = toFiniteNumber(obj.r ?? obj.radius);
        const startAngleDeg = toFiniteNumber(obj.startAngleDeg) ?? 0;
        const endAngleDeg = toFiniteNumber(obj.endAngleDeg) ?? 90;
        if (!r || r <= 0) continue;
        shapes.push({
          type: "sector",
          x,
          y,
          r,
          startAngleDeg,
          endAngleDeg,
          ...common,
        });
      } else if (type === "ellipse") {
        const rx = toFiniteNumber(obj.rx) ?? toFiniteNumber(obj.r);
        const ry = toFiniteNumber(obj.ry) ?? toFiniteNumber(obj.r);
        if (!rx || !ry || rx <= 0 || ry <= 0) continue;
        shapes.push({
          type: "ellipse",
          x,
          y,
          rx,
          ry,
          rotationDeg: toFiniteNumber(obj.rotationDeg) ?? 0,
          ...common,
        });
      } else if (type === "regularPolygon") {
        const r = toFiniteNumber(obj.r ?? obj.radius) ?? 2;
        const sides = Math.max(3, Math.min(24, Math.round(toFiniteNumber(obj.sides) ?? 6)));
        if (r <= 0) continue;
        shapes.push({
          type: "regularPolygon",
          x,
          y,
          r,
          sides,
          rotationDeg: toFiniteNumber(obj.rotationDeg) ?? 0,
          showAngles: obj.showAngles !== false,
          ...common,
        });
      } else {
        const width = toFiniteNumber(obj.width);
        const height = toFiniteNumber(obj.height);
        if (!width || !height || width <= 0 || height <= 0) continue;
        const cornerRadius = toFiniteNumber(obj.cornerRadius ?? obj.rx);
        shapes.push({
          type: "rect",
          x,
          y,
          width,
          height,
          ...(cornerRadius !== null && cornerRadius > 0 ? { cornerRadius } : {}),
          showAngles: Boolean(obj.showAngles),
          ...common,
        });
      }
    }
  }

  const points: MathPointSpec[] = [];
  if (Array.isArray(args.points)) {
    for (const pt of args.points.slice(0, 120)) {
      if (!pt || typeof pt !== "object") continue;
      const obj = pt as Record<string, unknown>;
      const x = toFiniteNumber(obj.x);
      const y = toFiniteNumber(obj.y);
      if (x === null || y === null) continue;
      points.push({
        ...extractDyn(obj),
        x,
        y,
        color: cleanColor(obj.color, "#DC2626"),
        style: obj.style === "hollow" ? "hollow" : "filled",
        ...(toFiniteNumber(obj.radius)
          ? { radius: Math.max(2, Math.min(12, toFiniteNumber(obj.radius)!)) }
          : {}),
        label: cleanText(obj.label ?? obj.text ?? obj.content) || undefined,
      });
    }
  }

  const annotations: MathAnnotationSpec[] = [];
  if (Array.isArray(args.annotations)) {
    for (const a of args.annotations.slice(0, 150)) {
      if (!a || typeof a !== "object") continue;
      const obj = a as Record<string, unknown>;
      const x = toFiniteNumber(obj.x);
      const y = toFiniteNumber(obj.y);
      const content = cleanText(obj.content ?? obj.text ?? obj.label);
      if (x === null || y === null || !content) continue;
      const align =
        obj.align === "left" || obj.align === "right" ? obj.align : "center";
      const fontSize =
        obj.fontSize === "sm" || obj.fontSize === "lg" ? obj.fontSize : "md";
      const color = cleanColor(obj.color, "#1F1E1D");
      annotations.push({
        ...extractDyn(obj),
        x,
        y,
        content,
        isLatex: Boolean(obj.isLatex),
        color,
        fontSize,
        align,
        background: obj.background !== false,
        showAnchorDot:
          obj.showAnchorDot !== undefined
            ? Boolean(obj.showAnchorDot)
            : showAnnotationDots,
        ...(obj.dotColor ? { dotColor: cleanColor(obj.dotColor, color) } : {}),
      });
    }
  }

  const angles: MathAngleSpec[] = [];
  if (Array.isArray(args.angles)) {
    for (const ang of args.angles.slice(0, 60)) {
      if (!ang || typeof ang !== "object") continue;
      const obj = ang as Record<string, unknown>;
      const vertex = parsePoint2(obj.vertex);
      if (!vertex) continue;
      const p1 = parsePoint2(obj.p1) ?? undefined;
      const p2 = parsePoint2(obj.p2) ?? undefined;
      const startAngleDeg = toFiniteNumber(obj.startAngleDeg) ?? undefined;
      const endAngleDeg = toFiniteNumber(obj.endAngleDeg) ?? undefined;
      if (
        (!p1 || !p2) &&
        (startAngleDeg === undefined || endAngleDeg === undefined)
      ) {
        continue;
      }
      angles.push({
        ...extractDyn(obj),
        vertex,
        ...(p1 ? { p1 } : {}),
        ...(p2 ? { p2 } : {}),
        ...(startAngleDeg !== undefined ? { startAngleDeg } : {}),
        ...(endAngleDeg !== undefined ? { endAngleDeg } : {}),
        ...(toFiniteNumber(obj.radius)
          ? { radius: Math.max(8, Math.min(80, toFiniteNumber(obj.radius)!)) }
          : {}),
        color: cleanColor(obj.color, "#D97706"),
        ...(obj.fill
          ? { fill: cleanColor(obj.fill, "#FEF3C7") }
          : {}),
        fillOpacity: forceOpaqueOpacity(),
        label: cleanText(obj.label) || undefined,
        showDegrees: obj.showDegrees !== false,
        rightAngleSquare:
          obj.rightAngleSquare !== undefined
            ? Boolean(obj.rightAngleSquare)
            : undefined,
        reflex: Boolean(obj.reflex),
      });
    }
  }

  const boards: MathBoardSpec[] = [];
  let rejectedEmptyTable = false;
  if (Array.isArray(args.boards)) {
    for (const b of args.boards.slice(0, 10)) {
      if (!b || typeof b !== "object") continue;
      const obj = b as Record<string, unknown>;
      const rows = Math.max(
        1,
        Math.min(32, Math.round(toFiniteNumber(obj.rows) ?? 4))
      );
      const cols = Math.max(
        1,
        Math.min(32, Math.round(toFiniteNumber(obj.cols) ?? 4))
      );
      const x = toFiniteNumber(obj.x) ?? 0;
      const y = toFiniteNumber(obj.y) ?? 0;
      const width = toFiniteNumber(obj.width) ?? cols;
      const height = toFiniteNumber(obj.height) ?? rows;
      if (width <= 0 || height <= 0) continue;

      const rawStyle = typeof obj.style === "string" ? obj.style.toLowerCase() : "";
      const style: MathBoardSpec["style"] =
        rawStyle === "table" ||
        rawStyle === "matrix" ||
        rawStyle === "checker" ||
        rawStyle === "checkerboard" ||
        rawStyle === "grid"
          ? rawStyle === "checkerboard"
            ? "checker"
            : (rawStyle as MathBoardSpec["style"])
          : "grid";

      const rawColLabels = Array.isArray(obj.colLabels)
        ? obj.colLabels
        : Array.isArray(obj.headers)
          ? obj.headers
          : Array.isArray(obj.columns)
            ? obj.columns
            : undefined;
      const rawRowLabels = Array.isArray(obj.rowLabels)
        ? obj.rowLabels
        : Array.isArray(obj.rowsLabels)
          ? obj.rowsLabels
          : undefined;

      const rowLabels = rawRowLabels
        ? rawRowLabels.slice(0, rows).map((v) => cleanText(v, ""))
        : undefined;
      let colLabels = rawColLabels
        ? rawColLabels.slice(0, cols).map((v) => cleanText(v, ""))
        : undefined;

      const cells: MathBoardCellSpec[] = [];
      if (Array.isArray(obj.cells)) {
        for (const cell of obj.cells.slice(0, 512)) {
          if (!cell || typeof cell !== "object") continue;
          const cObj = cell as Record<string, unknown>;
          const row = toFiniteNumber(cObj.row ?? cObj.r);
          const col = toFiniteNumber(cObj.col ?? cObj.c);
          if (row === null || col === null) continue;
          const rIdx = Math.round(row);
          const cIdx = Math.round(col);
          if (rIdx < 0 || rIdx >= rows || cIdx < 0 || cIdx >= cols) continue;
          const rawCellFill = cObj.fill ?? cObj.fillColor ?? cObj.backgroundColor;
          const cellText = cleanText(
            cObj.text ?? cObj.value ?? cObj.label ?? cObj.content
          );
          cells.push({
            row: rIdx,
            col: cIdx,
            ...(rawCellFill ? { fill: cleanColor(rawCellFill, "#E2E8F0") } : {}),
            ...(cellText ? { text: cellText } : {}),
            ...(cObj.textColor
              ? { textColor: cleanColor(cObj.textColor, "#1F1E1D") }
              : {}),
            ...(cObj.bold !== undefined ? { bold: Boolean(cObj.bold) } : {}),
            ...(cObj.highlight
              ? { highlight: cleanColor(cObj.highlight, "#D97706") }
              : {}),
          });
        }
      } else if (Array.isArray(obj.data) || Array.isArray(obj.values)) {
        const gridData = (Array.isArray(obj.data) ? obj.data : obj.values) as unknown[];
        for (let rIdx = 0; rIdx < Math.min(rows, gridData.length); rIdx++) {
          const rowArr = gridData[rIdx];
          if (!Array.isArray(rowArr)) continue;
          for (let cIdx = 0; cIdx < Math.min(cols, rowArr.length); cIdx++) {
            const cellText = cleanText(rowArr[cIdx]);
            if (cellText) {
              cells.push({ row: rIdx, col: cIdx, text: cellText });
            }
          }
        }
      }

      // If style is "table" with headerRow and colLabels, move colLabels into row 0 when row 0 has no text
      if (
        style === "table" &&
        obj.headerRow !== false &&
        colLabels &&
        colLabels.some(Boolean) &&
        !cells.some((c) => c.row === 0 && Boolean(c.text))
      ) {
        for (let cIdx = 0; cIdx < Math.min(cols, colLabels.length); cIdx++) {
          const lbl = colLabels[cIdx];
          if (lbl) {
            cells.push({ row: 0, col: cIdx, text: lbl, bold: true });
          }
        }
        colLabels = undefined;
      }

      // Reject empty broken "table" boards that contain zero data cells
      const hasBodyContent = cells.some(
        (c) => (rows <= 1 || c.row >= 1) && Boolean(c.text || c.fill || c.highlight)
      );
      if (style === "table" && !hasBodyContent) {
        rejectedEmptyTable = true;
        continue;
      }

      boards.push({
        ...extractDyn(obj),
        x,
        y,
        width,
        height,
        rows,
        cols,
        style,
        ...(obj.headerRow !== undefined ? { headerRow: Boolean(obj.headerRow) } : {}),
        ...(obj.headerFill
          ? { headerFill: cleanColor(obj.headerFill, "#EFECE4") }
          : {}),
        ...(obj.headerTextColor
          ? { headerTextColor: cleanColor(obj.headerTextColor, "#1F1E1D") }
          : {}),
        ...(obj.striped !== undefined ? { striped: Boolean(obj.striped) } : {}),
        ...(obj.lightColor
          ? { lightColor: cleanColor(obj.lightColor, "#FFFFFF") }
          : {}),
        ...(obj.darkColor
          ? { darkColor: cleanColor(obj.darkColor, "#EFECE4") }
          : {}),
        ...(obj.borderColor
          ? { borderColor: cleanColor(obj.borderColor, "#1F1E1D") }
          : {}),
        ...(obj.gridLineColor
          ? { gridLineColor: cleanColor(obj.gridLineColor, "#CBD5E1") }
          : {}),
        showCoordinates: Boolean(obj.showCoordinates),
        ...(rowLabels && rowLabels.some(Boolean) ? { rowLabels } : {}),
        ...(colLabels && colLabels.some(Boolean) ? { colLabels } : {}),
        ...(cells.length > 0 ? { cells } : {}),
        ...(cleanText(obj.label) ? { label: cleanText(obj.label) } : {}),
      });
    }
  }

  let scene3d: MathScene3DSpec | undefined;
  if (args.scene3d && typeof args.scene3d === "object") {
    const sObj = args.scene3d as Record<string, unknown>;
    const solids: Math3DSolidSpec[] = [];
    if (Array.isArray(sObj.solids)) {
      for (const sd of sObj.solids.slice(0, 20)) {
        if (!sd || typeof sd !== "object") continue;
        const o = sd as Record<string, unknown>;
        const rawKind =
          typeof o.kind === "string" ? o.kind.trim() : "cube";
        const kind: Math3DSolidKind = VALID_SOLID_KINDS.has(
          rawKind as Math3DSolidKind
        )
          ? (rawKind as Math3DSolidKind)
          : "cube";

        const vertices: [number, number, number][] = [];
        if (Array.isArray(o.vertices)) {
          for (const v of o.vertices.slice(0, 128)) {
            const parsed = parseTuple3(v);
            if (parsed) vertices.push(parsed);
          }
        }
        const faces: number[][] = [];
        if (Array.isArray(o.faces)) {
          for (const f of o.faces.slice(0, 128)) {
            if (!Array.isArray(f)) continue;
            const idxs = f
              .map((n) => toFiniteNumber(n))
              .filter((n): n is number => n !== null && n >= 0)
              .map((n) => Math.round(n));
            if (idxs.length >= 3) faces.push(idxs);
          }
        }

        if (kind === "polyhedron" && (vertices.length < 3 || faces.length < 1)) {
          continue;
        }

        solids.push({
          kind,
          x: toFiniteNumber(o.x) ?? 0,
          y: toFiniteNumber(o.y) ?? 0,
          z: toFiniteNumber(o.z) ?? 0,
          ...(toFiniteNumber(o.size) !== null
            ? { size: Math.max(0.1, toFiniteNumber(o.size)!) }
            : {}),
          ...(toFiniteNumber(o.dx) !== null
            ? { dx: Math.max(0.1, toFiniteNumber(o.dx)!) }
            : {}),
          ...(toFiniteNumber(o.dy) !== null
            ? { dy: Math.max(0.1, toFiniteNumber(o.dy)!) }
            : {}),
          ...(toFiniteNumber(o.dz) !== null
            ? { dz: Math.max(0.1, toFiniteNumber(o.dz)!) }
            : {}),
          ...(toFiniteNumber(o.radius) !== null
            ? { radius: Math.max(0.1, toFiniteNumber(o.radius)!) }
            : {}),
          ...(toFiniteNumber(o.height) !== null
            ? { height: Math.max(0.1, toFiniteNumber(o.height)!) }
            : {}),
          ...(toFiniteNumber(o.sides) !== null
            ? { sides: Math.max(3, Math.min(32, Math.round(toFiniteNumber(o.sides)!))) }
            : {}),
          ...(toFiniteNumber(o.segments) !== null
            ? {
                segments: Math.max(
                  6,
                  Math.min(36, Math.round(toFiniteNumber(o.segments)!))
                ),
              }
            : {}),
          ...(vertices.length > 0 ? { vertices } : {}),
          ...(faces.length > 0 ? { faces } : {}),
          color: cleanColor(o.color, "#0284C7"),
          ...(o.fill
            ? { fill: cleanColor(o.fill, "#BAE6FD") }
            : {}),
          opacity: forceOpaqueOpacity(),
          wireframe: Boolean(o.wireframe),
          showHiddenEdges: o.showHiddenEdges !== false,
          showVertices: Boolean(o.showVertices),
          ...(cleanText(o.label) ? { label: cleanText(o.label) } : {}),
        });
      }
    }

    const lines3d: Math3DLineSpec[] = [];
    if (Array.isArray(sObj.lines3d)) {
      for (const l of sObj.lines3d.slice(0, 120)) {
        if (!l || typeof l !== "object") continue;
        const o = l as Record<string, unknown>;
        const from = parseTuple3(o.from);
        const to = parseTuple3(o.to);
        if (!from || !to) continue;
        lines3d.push({
          from,
          to,
          color: cleanColor(o.color, "#1F1E1D"),
          strokeWidth: toFiniteNumber(o.strokeWidth) ?? 2.2,
          dashed: Boolean(o.dashed),
          arrowStart: Boolean(o.arrowStart),
          arrowEnd: Boolean(o.arrowEnd),
          ...(cleanText(o.label) ? { label: cleanText(o.label) } : {}),
        });
      }
    }

    const curves3d: Math3DCurveSpec[] = [];
    if (Array.isArray(sObj.curves3d)) {
      for (const c of sObj.curves3d.slice(0, 16)) {
        if (!c || typeof c !== "object") continue;
        const o = c as Record<string, unknown>;
        const xExpr = cleanText(o.xExpr);
        const yExpr = cleanText(o.yExpr);
        const zExpr = cleanText(o.zExpr);
        if (!xExpr || !yExpr || !zExpr) continue;
        const tMin = toFiniteNumber(o.tMin) ?? 0;
        const tMax = toFiniteNumber(o.tMax) ?? 6.283185;
        curves3d.push({
          xExpr,
          yExpr,
          zExpr,
          tMin,
          tMax: tMax > tMin ? tMax : tMin + 6.283185,
          color: cleanColor(o.color, "#7C3AED"),
          strokeWidth: toFiniteNumber(o.strokeWidth) ?? 2.4,
          dashed: Boolean(o.dashed),
          ...(cleanText(o.label) ? { label: cleanText(o.label) } : {}),
        });
      }
    }

    const surfaces3d: Math3DSurfaceSpec[] = [];
    if (Array.isArray(sObj.surfaces3d)) {
      for (const sf of sObj.surfaces3d.slice(0, 6)) {
        if (!sf || typeof sf !== "object") continue;
        const o = sf as Record<string, unknown>;
        const zExpr = cleanText(o.zExpr);
        if (!zExpr) continue;
        const sxMin = toFiniteNumber(o.xMin) ?? -3;
        const sxMax = toFiniteNumber(o.xMax) ?? 3;
        const syMin = toFiniteNumber(o.yMin) ?? -3;
        const syMax = toFiniteNumber(o.yMax) ?? 3;
        surfaces3d.push({
          zExpr,
          xMin: sxMin,
          xMax: sxMax > sxMin ? sxMax : sxMin + 6,
          yMin: syMin,
          yMax: syMax > syMin ? syMax : syMin + 6,
          steps: Math.max(6, Math.min(24, Math.round(toFiniteNumber(o.steps) ?? 14))),
          color: cleanColor(o.color, "#0284C7"),
          ...(o.fill ? { fill: cleanColor(o.fill, "#38BDF8") } : {}),
          opacity: forceOpaqueOpacity(),
          ...(cleanText(o.label) ? { label: cleanText(o.label) } : {}),
        });
      }
    }

    const points3d: Math3DPointSpec[] = [];
    if (Array.isArray(sObj.points3d)) {
      for (const pt of sObj.points3d.slice(0, 60)) {
        if (!pt || typeof pt !== "object") continue;
        const o = pt as Record<string, unknown>;
        const x = toFiniteNumber(o.x);
        const y = toFiniteNumber(o.y);
        const z = toFiniteNumber(o.z);
        if (x === null || y === null || z === null) continue;
        points3d.push({
          x,
          y,
          z,
          color: cleanColor(o.color, "#DC2626"),
          ...(cleanText(o.label) ? { label: cleanText(o.label) } : {}),
        });
      }
    }

    if (
      solids.length +
        lines3d.length +
        curves3d.length +
        surfaces3d.length +
        points3d.length >
      0
    ) {
      scene3d = {
        azimuthDeg: toFiniteNumber(sObj.azimuthDeg) ?? 36,
        elevationDeg: toFiniteNumber(sObj.elevationDeg) ?? 24,
        perspective: Math.max(0, Math.min(0.4, toFiniteNumber(sObj.perspective) ?? 0.08)),
        showAxes: sObj.showAxes !== false,
        axisLength: Math.max(1, toFiniteNumber(sObj.axisLength) ?? 5),
        xLabel: cleanText(sObj.xLabel, "x"),
        yLabel: cleanText(sObj.yLabel, "y"),
        zLabel: cleanText(sObj.zLabel, "z"),
        ...(toFiniteNumber(sObj.centerX) !== null
          ? { centerX: toFiniteNumber(sObj.centerX)! }
          : {}),
        ...(toFiniteNumber(sObj.centerY) !== null
          ? { centerY: toFiniteNumber(sObj.centerY)! }
          : {}),
        ...(toFiniteNumber(sObj.scale) !== null
          ? { scale: Math.max(0.1, toFiniteNumber(sObj.scale)!) }
          : {}),
        solids,
        lines3d,
        curves3d,
        surfaces3d,
        points3d,
      };
    }
  }

  const totalItems =
    functions.length +
    curves.length +
    lines.length +
    shapes.length +
    points.length +
    annotations.length +
    angles.length +
    boards.length +
    (scene3d ? 1 : 0);

  if (totalItems === 0) {
    return null;
  }

  if (
    rejectedEmptyTable &&
    boards.length === 0 &&
    functions.length === 0 &&
    curves.length === 0 &&
    lines.length === 0 &&
    points.length === 0 &&
    annotations.length === 0 &&
    angles.length === 0 &&
    !scene3d &&
    shapes.every((s) => !s.label && !s.fill)
  ) {
    return null;
  }

  // Auto-fit coordinate bounds when omitted by the caller
  if (
    rawXMin === null ||
    rawXMax === null ||
    rawYMin === null ||
    rawYMax === null
  ) {
    let minBx = Infinity;
    let maxBx = -Infinity;
    let minBy = Infinity;
    let maxBy = -Infinity;

    const expandX = (vx: number) => {
      if (Number.isFinite(vx)) {
        if (vx < minBx) minBx = vx;
        if (vx > maxBx) maxBx = vx;
      }
    };
    const expandY = (vy: number) => {
      if (Number.isFinite(vy)) {
        if (vy < minBy) minBy = vy;
        if (vy > maxBy) maxBy = vy;
      }
    };

    curves.forEach((c) => c.points.forEach((p) => { expandX(p.x); expandY(p.y); }));
    lines.forEach((l) => { expandX(l.x1); expandX(l.x2); expandY(l.y1); expandY(l.y2); });
    points.forEach((p) => { expandX(p.x); expandY(p.y); });
    annotations.forEach((a) => { expandX(a.x); expandY(a.y); });
    angles.forEach((a) => {
      expandX(a.vertex.x); expandY(a.vertex.y);
      if (a.p1) { expandX(a.p1.x); expandY(a.p1.y); }
      if (a.p2) { expandX(a.p2.x); expandY(a.p2.y); }
    });
    shapes.forEach((s) => {
      if (s.points) {
        s.points.forEach((p) => { expandX(p.x); expandY(p.y); });
      } else if (s.type === "circle" || s.type === "regularPolygon" || s.type === "sector") {
        const r = s.r ?? 2;
        expandX(s.x - r); expandX(s.x + r); expandY(s.y - r); expandY(s.y + r);
      } else if (s.type === "ellipse") {
        const rx = s.rx ?? 2;
        const ry = s.ry ?? 2;
        expandX(s.x - rx); expandX(s.x + rx); expandY(s.y - ry); expandY(s.y + ry);
      } else if (s.type === "rect" && s.width && s.height) {
        expandX(s.x); expandX(s.x + s.width); expandY(s.y); expandY(s.y + s.height);
      }
    });
    boards.forEach((b) => {
      const labelPadX = b.rowLabels || b.showCoordinates ? Math.max(0.6, b.width * 0.12) : 0;
      const labelPadY = b.colLabels || b.label ? Math.max(0.6, b.height * 0.15) : 0;
      expandX(b.x - labelPadX);
      expandX(b.x + b.width + 0.4);
      expandY(b.y - (b.showCoordinates ? 0.6 : 0.3));
      expandY(b.y + b.height + labelPadY);
    });

    if (Number.isFinite(minBx) && Number.isFinite(maxBx)) {
      const span = Math.max(2, maxBx - minBx);
      const pad = span * 0.12;
      if (rawXMin === null) xMin = Math.floor(minBx - pad);
      if (rawXMax === null) xMax = Math.ceil(maxBx + pad);
    }
    if (Number.isFinite(minBy) && Number.isFinite(maxBy)) {
      const span = Math.max(2, maxBy - minBy);
      const pad = span * 0.12;
      if (rawYMin === null) yMin = Math.floor(minBy - pad);
      if (rawYMax === null) yMax = Math.ceil(maxBy + pad);
    }
  }

  if (xMax <= xMin) {
    xMax = xMin + 10;
  }
  if (yMax <= yMin) {
    yMax = yMin + 10;
  }

  const rawXStep = toFiniteNumber(args.xStep);
  const rawYStep = toFiniteNumber(args.yStep);
  const xStep =
    rawXStep && rawXStep > 0 && (xMax - xMin) / rawXStep <= 80
      ? rawXStep
      : computeNiceStep(xMax - xMin);
  const yStep =
    rawYStep && rawYStep > 0 && (yMax - yMin) / rawYStep <= 80
      ? rawYStep
      : computeNiceStep(yMax - yMin);

  const xSpan = xMax - xMin;
  const ySpan = yMax - yMin;
  const params = normalizeParams(args.params);
  const animation = normalizeAnimation(args.animation);
  const steps = normalizeSteps(args.steps);
  const readouts = normalizeReadouts(args.readouts);

  const spanRatio = xSpan / ySpan;
  const hasGeometryOrBoards =
    shapes.length > 0 || angles.length > 0 || boards.length > 0;
  const equalAspect =
    typeof args.equalAspect === "boolean"
      ? args.equalAspect
      : Boolean(scene3d) ||
        (hasGeometryOrBoards &&
          functions.length === 0 &&
          spanRatio >= 0.35 &&
          spanRatio <= 3.5);

  return {
    id: `canvas-${idSeed}`,
    title,
    ...(subject ? { subject } : {}),
    gridMode,
    canvasHeight,
    equalAspect,
    ...(backgroundColor ? { backgroundColor } : {}),
    showAnnotationDots,
    xMin,
    xMax,
    yMin,
    yMax,
    xStep,
    yStep,
    ...(cleanText(args.xLabel) ? { xLabel: cleanText(args.xLabel) } : {}),
    ...(cleanText(args.yLabel) ? { yLabel: cleanText(args.yLabel) } : {}),
    functions,
    curves,
    lines,
    shapes,
    points,
    annotations,
    ...(angles.length > 0 ? { angles } : {}),
    ...(boards.length > 0 ? { boards } : {}),
    ...(scene3d ? { scene3d } : {}),
    ...(params ? { params } : {}),
    ...(animation ? { animation } : {}),
    ...(steps ? { steps } : {}),
    ...(readouts ? { readouts } : {}),
    ...(summary ? { summary } : {}),
  };
}

export function sanitizeMathCanvases(raw: unknown): MathCanvasData[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const valid: MathCanvasData[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const normalized = normalizeMathCanvasToolArgs(
      obj,
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.replace(/^canvas-/, "")
        : `restored-${i}`
    );
    if (normalized) {
      if (typeof obj.id === "string" && obj.id.trim()) {
        normalized.id = obj.id;
      }
      valid.push(normalized);
    }
  }
  return valid.length > 0 ? valid : undefined;
}
