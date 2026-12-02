import { create, all } from "mathjs";
import type {
  MathCanvasData,
  MathDynamicFields,
  MathReadoutSpec,
} from "@/lib/math-canvas";

/**
 * Live ("teaching") layer for the math canvas.
 * Pure functions only: slider params + animation clock T + teaching step
 * go in, a plain static MathCanvasData comes out, so the SVG renderer
 * does not need to know anything about interactivity.
 */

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

export type CanvasScope = Record<string, number>;

type Compiled = { evaluate: (scope: Record<string, unknown>) => unknown };
const compileCache = new Map<string, Compiled | null>();

function prepExpr(raw: string): string {
  return raw
    .replace(/×/g, "*")
    .replace(/÷/g, "/")
    .replace(/−/g, "-")
    .replace(/π/g, "pi")
    .replace(/\*\*/g, "^")
    .replace(/\bln\s*\(/gi, "log(")
    .replace(/\blg\s*\(/gi, "log10(")
    .trim();
}

function compileExpr(raw: string): Compiled | null {
  if (compileCache.has(raw)) return compileCache.get(raw)!;
  let compiled: Compiled | null = null;
  const prepared = prepExpr(raw);
  if (prepared && prepared.length <= 200) {
    try {
      compiled = math.compile(prepared);
    } catch {
      compiled = null;
    }
  }
  if (compileCache.size > 500) compileCache.clear();
  compileCache.set(raw, compiled);
  return compiled;
}

export function evalNumber(expr: string, scope: CanvasScope): number | null {
  const c = compileExpr(expr);
  if (!c) return null;
  try {
    const raw = c.evaluate({ ...scope });
    const val = typeof raw === "number" ? raw : Number(raw);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

function formatNumber(val: number, decimals: number): string {
  return val.toFixed(decimals);
}

// ---------- which canvases are live? ----------

const COLLECTIONS = [
  "functions",
  "curves",
  "lines",
  "shapes",
  "points",
  "annotations",
  "angles",
  "boards",
] as const;
type Collection = (typeof COLLECTIONS)[number];

function isDynItem(item: MathDynamicFields): boolean {
  return (
    item.step !== undefined ||
    item.untilStep !== undefined ||
    (item.bind !== undefined && item.bind.length > 0)
  );
}

export function hasCanvasDynamics(canvas: MathCanvasData): boolean {
  if (
    canvas.params?.length ||
    canvas.animation ||
    canvas.steps?.length ||
    canvas.readouts?.length
  ) {
    return true;
  }
  return COLLECTIONS.some((key) =>
    (canvas[key] as MathDynamicFields[] | undefined)?.some(isDynItem)
  );
}

// ---------- per-item resolving ----------

const BIND_ROOTS: Record<Collection, Set<string>> = {
  functions: new Set(),
  curves: new Set(["points"]),
  lines: new Set(["x1", "y1", "x2", "y2"]),
  shapes: new Set([
    "x", "y", "r", "rx", "ry", "width", "height",
    "rotationDeg", "startAngleDeg", "endAngleDeg", "points",
  ]),
  points: new Set(["x", "y", "radius"]),
  annotations: new Set(["x", "y"]),
  angles: new Set([
    "vertex", "p1", "p2", "startAngleDeg", "endAngleDeg", "radius",
  ]),
  boards: new Set(["x", "y", "width", "height"]),
};

const FORBIDDEN_KEYS = new Set(["__proto__", "constructor", "prototype"]);

function isVisible(item: MathDynamicFields, step: number | null): boolean {
  if (step === null) return true;
  if ((item.step ?? 0) > step) return false;
  if (item.untilStep !== undefined && step >= item.untilStep) return false;
  return true;
}

function substituteVars(expr: string, scope: CanvasScope): string {
  const keys = Object.keys(scope).sort((a, b) => b.length - a.length);
  if (keys.length === 0) return expr;
  const re = new RegExp(`\\b(${keys.join("|")})\\b`, "g");
  return expr.replace(re, (_m, name: string) => `(${scope[name]})`);
}

const OBJECT_BIND_ROOTS = new Set(["points", "vertex", "p1", "p2"]);

/** Set a numeric value at "root" or "root.sub" or "points.2.x". */
function setNumericPath(
  target: Record<string, unknown>,
  path: string,
  root: Set<string>,
  value: number
): void {
  const parts = path.split(".");
  if (!root.has(parts[0]) || parts.some((p) => FORBIDDEN_KEYS.has(p))) return;
  let cur: unknown = target;
  for (let i = 0; i < parts.length - 1; i++) {
    if (!cur || typeof cur !== "object") return;
    cur = (cur as Record<string, unknown>)[parts[i]];
  }
  if (!cur || typeof cur !== "object") return;
  const last = parts[parts.length - 1];
  const holder = cur as Record<string, unknown>;
  const isScalarTopLevel = parts.length === 1 && !OBJECT_BIND_ROOTS.has(last);
  if (
    (Object.prototype.hasOwnProperty.call(holder, last) &&
      typeof holder[last] === "number") ||
    (isScalarTopLevel && holder[last] === undefined)
  ) {
    holder[last] = value;
  }
}

const TEMPLATE_RE = /@\{([^{}]{1,120})\}/g;

function applyTemplate(text: string, scope: CanvasScope): string {
  return text.replace(TEMPLATE_RE, (_m, inner: string) => {
    const [expr, dec] = inner.split("|");
    const v = evalNumber(expr, scope);
    if (v === null) return "?";
    const d = Math.max(0, Math.min(6, Math.round(Number(dec ?? 2)) || 0));
    return formatNumber(v, d);
  });
}

function resolveItem<T extends MathDynamicFields>(
  item: T,
  key: Collection,
  scope: CanvasScope
): T {
  const rec = item as unknown as Record<string, unknown>;
  const hasBind = Boolean(item.bind && item.bind.length > 0);
  const hasTemplate =
    (typeof rec.content === "string" && rec.content.includes("@{")) ||
    (typeof rec.label === "string" && rec.label.includes("@{"));

  if (key === "functions") {
    const fn = item as unknown as Record<string, unknown>;
    const fields = ["expr", "xExpr", "yExpr", "rExpr", "fillToExpr"];
    let changed: Record<string, unknown> | null = null;
    for (const f of fields) {
      const v = fn[f];
      if (typeof v !== "string") continue;
      const next = substituteVars(v, scope);
      if (next !== v) {
        changed = changed ?? { ...fn };
        changed[f] = next;
      }
    }
    if (typeof fn.label === "string" && fn.label.includes("@{")) {
      const nextLabel = applyTemplate(fn.label, scope);
      if (nextLabel !== fn.label) {
        changed = changed ?? { ...fn };
        changed.label = nextLabel;
      }
    }
    return (changed ?? item) as unknown as T;
  }

  if (!hasBind && !hasTemplate) return item;

  const clone = JSON.parse(JSON.stringify(item)) as Record<string, unknown>;
  if (hasBind) {
    for (const b of item.bind ?? []) {
      const eq = b.indexOf("=");
      if (eq < 1) continue;
      const path = b.slice(0, eq).trim();
      const value = evalNumber(b.slice(eq + 1), scope);
      if (value === null) continue;
      setNumericPath(clone, path, BIND_ROOTS[key], value);
    }
  }
  if (typeof clone.content === "string") clone.content = applyTemplate(clone.content, scope);
  if (typeof clone.label === "string") clone.label = applyTemplate(clone.label, scope);
  return clone as unknown as T;
}

// ---------- public API ----------

/**
 * Returns a resolver that keeps array identities stable between frames when
 * nothing inside them changed, so the renderer's useMemo calls stay cheap.
 */
export function createCanvasResolver() {
  let prev: MathCanvasData | null = null;

  return function resolve(
    canvas: MathCanvasData,
    scope: CanvasScope,
    step: number | null
  ): MathCanvasData {
    const out: MathCanvasData = { ...canvas };
    for (const key of COLLECTIONS) {
      const src = (canvas[key] ?? []) as MathDynamicFields[];
      const next = src
        .filter((it) => isVisible(it, step))
        .map((it) => resolveItem(it, key, scope));
      const before = prev?.[key] as unknown[] | undefined;
      const same =
        before !== undefined &&
        before.length === next.length &&
        next.every((it, i) => it === before[i]);
      (out as unknown as Record<string, unknown>)[key] = same ? before : next;
    }
    prev = out;
    return out;
  };
}

export interface ResolvedReadout {
  label: string;
  value: string;
  unit?: string;
}

export function evaluateReadouts(
  readouts: MathReadoutSpec[] | undefined,
  scope: CanvasScope
): ResolvedReadout[] {
  if (!readouts) return [];
  return readouts.map((r) => {
    const v = evalNumber(r.expr, scope);
    return {
      label: r.label,
      value: v === null ? "-" : formatNumber(v, r.decimals),
      ...(r.unit ? { unit: r.unit } : {}),
    };
  });
}
