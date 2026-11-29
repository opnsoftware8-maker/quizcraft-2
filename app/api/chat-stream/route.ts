import { NextRequest, NextResponse } from "next/server";
import {
  FunctionDeclaration,
  GenerateContentResponse,
  Type,
} from "@google/genai";
import {
  generateChatStreamWithFallback,
  hasGeminiApiKey,
  MissingGeminiKeyError,
  isMissingGeminiKeyError,
} from "@/lib/gemini";
import {
  evaluateFormulaWithMathJs,
  MathVariableInput,
} from "@/lib/math-evaluator";
import { normalizeTableToolArgs } from "@/lib/structured-table";
import { normalizeMathCanvasToolArgs } from "@/lib/math-canvas";

export const dynamic = "force-dynamic";

type StreamThinkingStage =
  | "thinking"
  | "calculating"
  | "building_table"
  | "drawing_graph"
  | "composing";

interface IncomingChatFile {
  name?: string;
  mimeType?: string;
  kind?: "image" | "pdf" | "text";
  base64Data?: string;
  textContent?: string;
}

interface IncomingChatMessage {
  role: "user" | "assistant";
  content: string;
  files?: IncomingChatFile[];
}

interface IncomingEmotionOption {
  id: string;
  label: string;
}

const EMOJI_STRIP_REGEX =
  /(?:\p{Extended_Pictographic}(?:\uFE0F|\u200D\p{Extended_Pictographic})*)|[\u{1F1E6}-\u{1F1FF}]|[\u2600-\u27BF]\uFE0F?|\d\uFE0F?\u20E3|\uFE0F/gu;

function stripEmojis(text: string): string {
  return text.replace(EMOJI_STRIP_REGEX, "");
}

const calculateMathDeclaration: FunctionDeclaration = {
  name: "calculate_math",
  description:
    "Evaluate a mathematical formula or expression with exact numerical/symbolic precision using Math.js. Extract variables from the problem, pass the formula and variable list, and use the returned result in your response.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      formula: {
        type: Type.STRING,
        description:
          "Math.js compatible formula or expression, e.g. '0.5 * m * v^2', '(-b + sqrt(b^2 - 4*a*c)) / (2*a)', 'P * (1 + r/n)^(n*t)', 'sqrt(x^2 + y^2)', 'derivative(\"x^3 + 2*x\", \"x\")'. Use '*' explicitly for multiplication and '^' for powers.",
      },
      variables: {
        type: Type.ARRAY,
        description:
          "Variables extracted from the user problem or formula to substitute before evaluating.",
        items: {
          type: Type.OBJECT,
          properties: {
            name: {
              type: Type.STRING,
              description: "Variable name used in the formula (e.g. 'm', 'v', 'a', 'r').",
            },
            value: {
              type: Type.STRING,
              description:
                "Numeric or Math.js value string (e.g. '10', '9.81', '3/4', '45 deg', 'pi').",
            },
          },
          required: ["name", "value"],
        },
      },
    },
    required: ["formula"],
  },
};

const renderDataTableDeclaration: FunctionDeclaration = {
  name: "render_data_table",
  description:
    "Emit a clean interactive comparison or structured data table card directly in the chat UI from object/list data. Automatically call this tool whenever comparing items, concepts, formulas, options, specs, pros/cons, statistics, or organizing multi-item object/list data.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description:
          "Short, clear title for the table card (no emojis).",
      },
      columns: {
        type: Type.ARRAY,
        description:
          "Ordered list of column header names.",
        items: {
          type: Type.STRING,
        },
      },
      rows: {
        type: Type.ARRAY,
        description:
          "Ordered list of row objects. Each row object contains a 'values' array aligned with the 'columns' order.",
        items: {
          type: Type.OBJECT,
          properties: {
            values: {
              type: Type.ARRAY,
              description:
                "Cell text values corresponding 1-to-1 with each column header.",
              items: {
                type: Type.STRING,
              },
            },
          },
          required: ["values"],
        },
      },
      summary: {
        type: Type.STRING,
        description:
          "Optional brief 1-line note or takeaway shown below the table.",
      },
    },
    required: ["title", "columns", "rows"],
  },
};

const renderMathCanvasDeclaration: FunctionDeclaration = {
  name: "render_math_canvas",
  description:
    "Render an interactive, zoomable X-Y coordinate sheet / math graph / 3D geometry & surface plotter / angle-annotated polygon / chessboard & structured simulation board in the chat UI. Call whenever the user asks about mathematics, geometry, triangles/angles, 3D shapes or surfaces, physics, vectors, matrices, fractions layout, structured grids/chessboards, or spatial simulations.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: "Clear concise title for the graph or math sheet (no emojis).",
      },
      subject: {
        type: Type.STRING,
        description: "Academic subject (e.g. 'Mathematics', 'Geometry', '3D Geometry', 'Calculus', 'Linear Algebra', 'Physics', 'Simulation', 'Chess').",
      },
      gridMode: {
        type: Type.STRING,
        description:
          "'invisible' for blank paper with hidden X-Y coordinate positioning (ideal for fractions, matrices, pure 2D/3D geometry, chessboards, simulations), 'faint' for subtle dotted coordinate lines, or 'axes' for a full Cartesian X-Y coordinate plane with ticks and arrows.",
      },
      canvasHeight: {
        type: Type.STRING,
        description: "'compact', 'standard', or 'tall' depending on vertical space needed.",
      },
      backgroundColor: {
        type: Type.STRING,
        description: "Optional paper background color (any CSS color like '#FFFFFF', '#FAF9F5', 'rgb(...)').",
      },
      showAnnotationDots: {
        type: Type.BOOLEAN,
        description: "Default true: renders a crisp coordinate marker dot at each annotation's exact (x, y) point.",
      },
      xMin: {
        type: Type.NUMBER,
        description: "Left bound of X coordinate space (e.g. -10 or 0).",
      },
      xMax: {
        type: Type.NUMBER,
        description: "Right bound of X coordinate space (e.g. 10).",
      },
      yMin: {
        type: Type.NUMBER,
        description: "Bottom bound of Y coordinate space (e.g. -10 or 0).",
      },
      yMax: {
        type: Type.NUMBER,
        description: "Top bound of Y coordinate space (e.g. 10).",
      },
      xStep: {
        type: Type.NUMBER,
        description: "Optional grid/tick interval along X axis.",
      },
      yStep: {
        type: Type.NUMBER,
        description: "Optional grid/tick interval along Y axis.",
      },
      xLabel: {
        type: Type.STRING,
        description: "Optional X axis label (e.g. 'x', 't (s)').",
      },
      yLabel: {
        type: Type.STRING,
        description: "Optional Y axis label (e.g. 'y', 'f(x)').",
      },
      functions: {
        type: Type.ARRAY,
        description: "Mathematical functions plotted via Math.js: Cartesian y=f(x), Parametric (x(t), y(t)), or Polar r(theta), with optional shaded area fill.",
        items: {
          type: Type.OBJECT,
          properties: {
            kind: { type: Type.STRING, description: "'cartesian' (default), 'parametric', or 'polar'." },
            expr: {
              type: Type.STRING,
              description: "Math.js expression in x (for cartesian), e.g. 'x^2 - 4', 'sin(x)', '1/x'.",
            },
            xExpr: { type: Type.STRING, description: "Parametric x(t), e.g. '3*cos(t)'." },
            yExpr: { type: Type.STRING, description: "Parametric y(t), e.g. '2*sin(t)'." },
            rExpr: { type: Type.STRING, description: "Polar r(theta), e.g. '4*cos(3*theta)'." },
            xMin: { type: Type.NUMBER, description: "Optional start x." },
            xMax: { type: Type.NUMBER, description: "Optional end x." },
            tMin: { type: Type.NUMBER, description: "Optional start parameter t/theta." },
            tMax: { type: Type.NUMBER, description: "Optional end parameter t/theta." },
            color: { type: Type.STRING, description: "Any CSS color e.g. '#0284C7', '#DC2626', 'hsl(210, 90%, 50%)'." },
            dashed: { type: Type.BOOLEAN, description: "Optional dashed stroke." },
            fillToY: { type: Type.NUMBER, description: "Shade area between curve and y = fillToY (e.g. 0)." },
            fillColor: { type: Type.STRING, description: "Optional solid opaque area fill color (e.g. '#BAE6FD')." },
            label: { type: Type.STRING, description: "Optional equation label." },
          },
          required: ["expr", "color"],
        },
      },
      curves: {
        type: Type.ARRAY,
        description: "Smooth spline curves or closed polygons defined by (x, y) vertices. Closed non-smooth polygons (smooth: false, closed: true) automatically show interior angle arcs and degree labels unless showAngles: false.",
        items: {
          type: Type.OBJECT,
          properties: {
            points: {
              type: Type.ARRAY,
              description: "Ordered (x, y) points along the curve or polygon.",
              items: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                },
                required: ["x", "y"],
              },
            },
            smooth: { type: Type.BOOLEAN, description: "True for smooth spline, false for straight polygon/polyline edges." },
            closed: { type: Type.BOOLEAN, description: "True to close polygon/shape." },
            color: { type: Type.STRING, description: "Stroke CSS color." },
            fill: { type: Type.STRING, description: "Any solid opaque CSS fill color e.g. '#38BDF8', '#FEF08A'." },
            fillPattern: { type: Type.STRING, description: "'solid', 'hatched', 'dots', or 'crosshatch'." },
            dashed: { type: Type.BOOLEAN },
            arrowEnd: { type: Type.BOOLEAN },
            showAngles: { type: Type.BOOLEAN, description: "Auto-draw interior angle arcs and degree labels at every vertex of a closed polygon." },
            showVertices: { type: Type.BOOLEAN, description: "Render dots at polygon vertices." },
            label: { type: Type.STRING },
          },
          required: ["points", "color"],
        },
      },
      lines: {
        type: Type.ARRAY,
        description: "Straight line segments, rays, vectors (arrowEnd: true), division bars, or geometric edges.",
        items: {
          type: Type.OBJECT,
          properties: {
            x1: { type: Type.NUMBER },
            y1: { type: Type.NUMBER },
            x2: { type: Type.NUMBER },
            y2: { type: Type.NUMBER },
            color: { type: Type.STRING },
            strokeWidth: { type: Type.NUMBER },
            dashed: { type: Type.BOOLEAN },
            arrowStart: { type: Type.BOOLEAN },
            arrowEnd: { type: Type.BOOLEAN },
            label: { type: Type.STRING },
          },
          required: ["x1", "y1", "x2", "y2", "color"],
        },
      },
      shapes: {
        type: Type.ARRAY,
        description: "Circles, rectangles, ellipses, polygons, or regular polygons on the X-Y coordinate sheet.",
        items: {
          type: Type.OBJECT,
          properties: {
            type: { type: Type.STRING, description: "'circle', 'rect', 'ellipse', 'polygon', or 'regularPolygon'." },
            x: { type: Type.NUMBER, description: "Center x (circle/ellipse/regularPolygon) or bottom-left x (rect)." },
            y: { type: Type.NUMBER, description: "Center y (circle/ellipse/regularPolygon) or bottom-left y (rect)." },
            r: { type: Type.NUMBER, description: "Radius (for circle or regularPolygon)." },
            rx: { type: Type.NUMBER, description: "X radius (for ellipse)." },
            ry: { type: Type.NUMBER, description: "Y radius (for ellipse)." },
            width: { type: Type.NUMBER, description: "Width (for rect)." },
            height: { type: Type.NUMBER, description: "Height (for rect)." },
            sides: { type: Type.NUMBER, description: "Number of sides (for regularPolygon, e.g. 5, 6, 8)." },
            rotationDeg: { type: Type.NUMBER },
            points: {
              type: Type.ARRAY,
              description: "Vertices for type: 'polygon'.",
              items: {
                type: Type.OBJECT,
                properties: {
                  x: { type: Type.NUMBER },
                  y: { type: Type.NUMBER },
                },
                required: ["x", "y"],
              },
            },
            color: { type: Type.STRING },
            fill: { type: Type.STRING },
            fillOpacity: { type: Type.NUMBER },
            fillPattern: { type: Type.STRING, description: "'solid', 'hatched', 'dots', or 'crosshatch'." },
            showAngles: { type: Type.BOOLEAN, description: "Show interior angle arcs and degrees on polygon/regularPolygon." },
            dashed: { type: Type.BOOLEAN },
          },
          required: ["type", "x", "y", "color"],
        },
      },
      angles: {
        type: Type.ARRAY,
        description: "Explicit angle arcs with automatic degree calculation and optional shaded sector or 90-degree right-angle square.",
        items: {
          type: Type.OBJECT,
          properties: {
            vertex: {
              type: Type.OBJECT,
              properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER } },
              required: ["x", "y"],
            },
            p1: {
              type: Type.OBJECT,
              description: "Point along first ray from vertex.",
              properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER } },
              required: ["x", "y"],
            },
            p2: {
              type: Type.OBJECT,
              description: "Point along second ray from vertex.",
              properties: { x: { type: Type.NUMBER }, y: { type: Type.NUMBER } },
              required: ["x", "y"],
            },
            startAngleDeg: { type: Type.NUMBER, description: "Alternative to p1/p2: start angle in degrees." },
            endAngleDeg: { type: Type.NUMBER, description: "Alternative to p1/p2: end angle in degrees." },
            radius: { type: Type.NUMBER, description: "Arc radius in pixels (default ~26)." },
            color: { type: Type.STRING },
            fill: { type: Type.STRING },
            fillOpacity: { type: Type.NUMBER },
            label: { type: Type.STRING, description: "Optional symbol e.g. 'theta' or 'alpha'." },
            showDegrees: { type: Type.BOOLEAN, description: "Default true: auto-renders exact calculated degrees." },
            rightAngleSquare: { type: Type.BOOLEAN, description: "Force 90-degree square corner marker." },
            reflex: { type: Type.BOOLEAN },
          },
          required: ["vertex", "color"],
        },
      },
      boards: {
        type: Type.ARRAY,
        description: "Structured grids, simulation boards, matrices, or real chessboards (e.g. 8x8 chessboard with pieces & coordinates).",
        items: {
          type: Type.OBJECT,
          properties: {
            x: { type: Type.NUMBER, description: "Bottom-left X." },
            y: { type: Type.NUMBER, description: "Bottom-left Y." },
            width: { type: Type.NUMBER },
            height: { type: Type.NUMBER },
            rows: { type: Type.NUMBER },
            cols: { type: Type.NUMBER },
            style: { type: Type.STRING, description: "'checkerboard', 'grid', or 'matrix'." },
            preset: { type: Type.STRING, description: "'chessboard' (empty 8x8 with coordinates) or 'chess_start' (full initial 32 chess pieces)." },
            lightColor: { type: Type.STRING },
            darkColor: { type: Type.STRING },
            borderColor: { type: Type.STRING },
            showCoordinates: { type: Type.BOOLEAN },
            cells: {
              type: Type.ARRAY,
              description: "Optional custom colored cells, labels, or chess pieces ('K','Q','R','B','N','P' white; 'k','q','r','b','n','p' black) at (row 0..rows-1 from top, col 0..cols-1 from left).",
              items: {
                type: Type.OBJECT,
                properties: {
                  row: { type: Type.NUMBER },
                  col: { type: Type.NUMBER },
                  fill: { type: Type.STRING },
                  text: { type: Type.STRING },
                  textColor: { type: Type.STRING },
                  piece: { type: Type.STRING },
                  highlight: { type: Type.STRING },
                },
                required: ["row", "col"],
              },
            },
          },
          required: ["x", "y", "width", "height", "rows", "cols"],
        },
      },
      scene3d: {
        type: Type.OBJECT,
        description: "Interactive 3D mathematical geometry, solids, 3D parametric curves, 3D surfaces z=f(x,y), and 3D vectors computed via Math.js linear algebra.",
        properties: {
          azimuthDeg: { type: Type.NUMBER, description: "Horizontal camera orbit angle in degrees (default 36)." },
          elevationDeg: { type: Type.NUMBER, description: "Vertical camera tilt angle in degrees (default 24)." },
          perspective: { type: Type.NUMBER, description: "Perspective factor 0..0.3 (default 0.08)." },
          showAxes: { type: Type.BOOLEAN, description: "Render 3D X, Y, Z axes (default true)." },
          axisLength: { type: Type.NUMBER },
          centerX: { type: Type.NUMBER },
          centerY: { type: Type.NUMBER },
          scale: { type: Type.NUMBER },
          solids: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                kind: { type: Type.STRING, description: "'cube', 'cuboid', 'pyramid', 'prism', 'cone', 'cylinder', 'sphere', 'tetrahedron', 'octahedron', or 'polyhedron'." },
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                z: { type: Type.NUMBER },
                size: { type: Type.NUMBER },
                dx: { type: Type.NUMBER },
                dy: { type: Type.NUMBER },
                dz: { type: Type.NUMBER },
                radius: { type: Type.NUMBER },
                height: { type: Type.NUMBER },
                sides: { type: Type.NUMBER },
                color: { type: Type.STRING },
                fill: { type: Type.STRING },
                opacity: { type: Type.NUMBER },
                wireframe: { type: Type.BOOLEAN },
                showHiddenEdges: { type: Type.BOOLEAN },
                showVertices: { type: Type.BOOLEAN },
                label: { type: Type.STRING },
              },
              required: ["kind", "color"],
            },
          },
          lines3d: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                from: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                to: { type: Type.ARRAY, items: { type: Type.NUMBER } },
                color: { type: Type.STRING },
                dashed: { type: Type.BOOLEAN },
                arrowEnd: { type: Type.BOOLEAN },
                label: { type: Type.STRING },
              },
              required: ["from", "to", "color"],
            },
          },
          curves3d: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                xExpr: { type: Type.STRING },
                yExpr: { type: Type.STRING },
                zExpr: { type: Type.STRING },
                tMin: { type: Type.NUMBER },
                tMax: { type: Type.NUMBER },
                color: { type: Type.STRING },
                label: { type: Type.STRING },
              },
              required: ["xExpr", "yExpr", "zExpr", "tMin", "tMax", "color"],
            },
          },
          surfaces3d: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                zExpr: { type: Type.STRING, description: "Math.js z = f(x, y), e.g. '0.25*(x^2 - y^2)' or '2*sin(x)*cos(y)'." },
                xMin: { type: Type.NUMBER },
                xMax: { type: Type.NUMBER },
                yMin: { type: Type.NUMBER },
                yMax: { type: Type.NUMBER },
                steps: { type: Type.NUMBER },
                color: { type: Type.STRING },
                fill: { type: Type.STRING },
                opacity: { type: Type.NUMBER },
              },
              required: ["zExpr", "xMin", "xMax", "yMin", "yMax", "color"],
            },
          },
          points3d: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                x: { type: Type.NUMBER },
                y: { type: Type.NUMBER },
                z: { type: Type.NUMBER },
                color: { type: Type.STRING },
                label: { type: Type.STRING },
              },
              required: ["x", "y", "z", "color"],
            },
          },
        },
      },
      points: {
        type: Type.ARRAY,
        description: "Key coordinate markers (vertices, roots, intersections).",
        items: {
          type: Type.OBJECT,
          properties: {
            x: { type: Type.NUMBER },
            y: { type: Type.NUMBER },
            color: { type: Type.STRING },
            style: { type: Type.STRING, description: "'filled' or 'hollow'." },
            label: { type: Type.STRING },
          },
          required: ["x", "y", "color"],
        },
      },
      annotations: {
        type: Type.ARRAY,
        description:
          "Text, numbers, fractions, matrices, or equations placed at exact (x, y) positions (with an automatic coordinate anchor marker dot by default; set showAnchorDot: false to hide it). Use isLatex: true for KaTeX formatting.",
        items: {
          type: Type.OBJECT,
          properties: {
            x: { type: Type.NUMBER },
            y: { type: Type.NUMBER },
            content: { type: Type.STRING },
            isLatex: { type: Type.BOOLEAN },
            color: { type: Type.STRING },
            fontSize: { type: Type.STRING, description: "'sm', 'md', or 'lg'." },
            align: { type: Type.STRING, description: "'center', 'left', or 'right'." },
            background: { type: Type.BOOLEAN },
            showAnchorDot: { type: Type.BOOLEAN, description: "Default true: show dot marking exact (x, y) coordinate." },
            dotColor: { type: Type.STRING },
          },
          required: ["x", "y", "content", "color"],
        },
      },
      summary: {
        type: Type.STRING,
        description: "Optional brief 1-line note shown below the graph card.",
      },
    },
    required: ["title", "gridMode", "xMin", "xMax", "yMin", "yMax"],
  },
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawMessages: IncomingChatMessage[] = Array.isArray(body?.messages)
      ? body.messages
      : [];
    const language: string = body?.language === "en" ? "en" : "th";
    const chatMode: "casual" | "tutor" =
      body?.chatMode === "casual" ? "casual" : "tutor";
    const customApiKey: string | undefined =
      body?.customApiKey || req.headers.get("x-gemini-api-key") || undefined;

    if (!hasGeminiApiKey(customApiKey)) {
      const missingErr = new MissingGeminiKeyError();
      return NextResponse.json(
        { error: missingErr.message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }

    const rawPersona = body?.persona;
    const personaName =
      rawPersona && typeof rawPersona.name === "string"
        ? rawPersona.name.trim().slice(0, 120)
        : "";
    const personaDescription =
      rawPersona && typeof rawPersona.description === "string"
        ? rawPersona.description.trim().slice(0, 50000)
        : "";

    const rawEmotions = Array.isArray(body?.emotions) ? body.emotions : [];
    const validEmotions: IncomingEmotionOption[] = [];
    const seenLabels = new Set<string>();
    for (const item of rawEmotions) {
      if (!item || typeof item !== "object") continue;
      const id = typeof item.id === "string" ? item.id.trim().slice(0, 128) : "";
      const label =
        typeof item.label === "string"
          ? item.label.replace(/\s+/g, " ").trim().slice(0, 80)
          : "";
      if (!label) continue;
      const key = label.toLowerCase();
      if (seenLabels.has(key)) continue;
      seenLabels.add(key);
      validEmotions.push({ id: id || label, label });
    }

    const validMessages = rawMessages.filter(
      (m) =>
        m &&
        (m.role === "user" || m.role === "assistant") &&
        ((typeof m.content === "string" && m.content.trim().length > 0) ||
          (Array.isArray(m.files) && m.files.length > 0))
    );

    if (validMessages.length === 0) {
      return NextResponse.json(
        {
          error:
            language === "en"
              ? "Please enter a message or attach a file before sending."
              : "กรุณาพิมพ์ข้อความหรือแนบไฟล์ก่อนส่ง",
        },
        { status: 400 }
      );
    }

    const buildUserParts = (m: IncomingChatMessage) => {
      const parts: any[] = [];
      const files = Array.isArray(m.files) ? m.files.slice(0, 5) : [];

      for (const f of files) {
        if (!f || typeof f !== "object") continue;
        const safeName =
          typeof f.name === "string" && f.name.trim()
            ? f.name.trim().slice(0, 120)
            : "attachment";

        if (
          (f.kind === "image" || f.kind === "pdf") &&
          typeof f.base64Data === "string" &&
          f.base64Data.length > 0
        ) {
          const cleanBase64 = f.base64Data.replace(/^data:[^;]+;base64,/, "");
          const safeMime =
            f.kind === "pdf"
              ? "application/pdf"
              : typeof f.mimeType === "string" && f.mimeType.startsWith("image/")
                ? f.mimeType
                : "image/jpeg";
          parts.push({
            inlineData: {
              mimeType: safeMime,
              data: cleanBase64,
            },
          });
        } else if (
          f.kind === "text" &&
          typeof f.textContent === "string" &&
          f.textContent.trim().length > 0
        ) {
          parts.push({
            text: `[Attached File: ${safeName}]\n${f.textContent.slice(0, 100000)}`,
          });
        } else {
          parts.push({
            text: `[Previously attached file: ${safeName}]`,
          });
        }
      }

      const trimmedText = typeof m.content === "string" ? m.content.trim() : "";
      if (trimmedText.length > 0) {
        parts.push({ text: trimmedText });
      } else if (parts.length > 0) {
        parts.push({
          text:
            language === "en"
              ? "Please read the attached homework image or file carefully and solve it, clearly showing both the final answer and step-by-step reasoning."
              : "โปรดอ่านรูปภาพหรือไฟล์การบ้านที่แนบมานี้อย่างละเอียด แล้วช่วยทำพร้อมแสดงทั้งคำตอบและวิธีคิดทีละขั้นตอนให้ชัดเจน",
        });
      }

      return parts;
    };

    const initialContents: any[] = validMessages.map((m) => ({
      role: m.role === "assistant" ? "model" : "user",
      parts:
        m.role === "assistant"
          ? [{ text: m.content }]
          : buildUserParts(m),
    }));

    const isCasualMode = chatMode === "casual";
    const hasPersona = Boolean(personaName || personaDescription);

    const baseInstruction = isCasualMode
      ? language === "en"
        ? `You are a natural, warm, and engaging conversational companion.
- Chat genuinely, naturally, and directly on whatever topic the user brings up, just like a real person in conversation.
- STRICT CONVERSATION RULE: You are in Casual Chat mode, NOT acting as a tutor right now. NEVER ask, offer, remind, or steer the conversation toward studying, homework, math/science problems, quizzes, exams, or lesson content (NEVER say things like "Do you have any homework or study questions?", "Want me to help with any problems?", or "Anything you want to learn today?").
- Only if the user explicitly asks a specific factual/calculation question or attaches a file themselves, answer what they asked directly; otherwise keep the conversation 100% casual and never ask for homework or study topics afterward.
- TOOLS (ONLY IF EXPLICITLY NEEDED): Only call \`calculate_math\`, \`render_data_table\`, or \`render_math_canvas\` if the user explicitly gives a calculation, comparison table request, or math/science graph problem. Never invoke them for casual conversation.
- NATURAL READABILITY & FORMATTING:
  - Write in clear, natural, human-friendly language. Avoid horizontal divider lines (\`---\`), excessive nested \`###\`/\`####\` headings, or raw code blocks unless the user asks for code.
- STRICT RULE (NEVER VIOLATE): NEVER use any emojis, emoticons, or pictorial Unicode symbols anywhere in your output (no 😊, ✨, 🚀, ✅, 📌, 👉, 💡, 🔥, etc.). Output plain text and clean Markdown syntax only.
- Respond in the same language the user writes in (defaulting to English unless they write in Thai).`
        : `คุณคือเพื่อนคุยและคู่สนทนาที่เป็นธรรมชาติ อบอุ่น จริงใจ และคุยสนุก
- พูดคุยโต้ตอบกับผู้ใช้ตามเรื่องที่คุยกันอย่างเป็นธรรมชาติ เหมือนคนคุยกันจริงๆ ในชีวิตประจำวัน
- กฎเหล็กของโหมดคุยเล่น (ห้ามละเมิดเด็ดขาด): ตอนนี้คุณอยู่ในโหมดคุยเล่น ไม่ใช่ติวเตอร์ ห้ามถาม ห้ามชวน ห้ามเสนอ และห้ามวกเข้าเรื่องการเรียน โจทย์ การบ้าน ข้อสอบ หรือเนื้อหาบทเรียนเองโดยเด็ดขาด (เช่น ห้ามพูดว่า "มีโจทย์ การบ้าน หรือเนื้อหาอะไรจะถามไหม", "อยากให้ช่วยติวหรือทำข้อไหนไหม", "วันนี้มีเรื่องเรียนอะไรอยากถามหรือเปล่า" หรือประโยคชวนทำการบ้านลักษณะนี้เด็ดขาด)
- ให้ชวนคุยหรือถามต่อเฉพาะเรื่องที่กำลังคุยเล่นกันอยู่เท่านั้น หากผู้ใช้ไม่ได้ส่งโจทย์หรือถามเรื่องเรียนมา ห้ามพูดถึงเรื่องเรียนหรือการบ้านเลย (และแม้ผู้ใช้จะถามแทรกมาเอง ก็ให้ตอบเฉพาะที่ถาม แล้วห้ามถามต่อท้ายว่ามีโจทย์หรือการบ้านอื่นอีกไหม)
- เครื่องมือเสริม (\`calculate_math\`, \`render_data_table\`, \`render_math_canvas\`): เรียกใช้เฉพาะเมื่อผู้ใช้ส่งโจทย์คำนวณ ตารางเปรียบเทียบ หรือคำถามกราฟมาเองอย่างชัดเจนเท่านั้น ห้ามเรียกใช้ในการคุยเล่นทั่วไป
- การเขียนข้อความให้อ่านเป็นธรรมชาติ:
  - เขียนด้วยภาษาพูดที่ลื่นไหล อ่านง่าย เป็นธรรมชาติ หลีกเลี่ยงเส้นคั่น \`---\` หัวข้อ \`###\` / \`####\` หรือบล็อกโค้ด (\`\`\`) ในบทสนทนาทั่วไป
- กฎเหล็กเด็ดขาด: ห้ามใช้อิโมจิ (Emoji) หรือสัญลักษณ์รูปภาพใดๆ ทั้งสิ้นในคำตอบไม่ว่าจะกรณีใดๆ (ห้ามมี 😊, ✨, 🚀, ✅, 📌, 👉, 💡, 🔥, 👍 ฯลฯ) ให้ใช้เฉพาะตัวอักษรปกติเท่านั้น
- ตอบเป็นภาษาเดียวกับที่ผู้ใช้พิมพ์มา (โดยค่าเริ่มต้นตอบเป็นภาษาไทย)`
      : language === "en"
        ? `You are OpenSolver (QuizCraft AI), an insightful, clear, and accurate academic tutor and assistant.
- Answer directly, accurately, and step-by-step when explaining problems, concepts, math, science, coding, or study questions.
- REAL MATH ENGINE (Math.js): Whenever a question involves arithmetic, algebra, formulas, physics/chemistry/finance calculations, or substituting numbers into a formula:
  1. Identify the **Formula** needed.
  2. Extract every **Variable** and its value from the user's message.
  3. ALWAYS call the \`calculate_math\` tool to perform the exact calculation with Math.js (never do mental arithmetic for non-trivial calculations).
  4. Show the formula, the extracted variables, the substitution step, and the exact verified result clearly.
- STRUCTURED TABLE CARDS (AUTOMATIC ON COMPARISON & LIST/OBJECT DATA):
  - Whenever you compare 2+ items, concepts, formulas, options, specs, pros/cons, or organize structured object/list data or pasted data blocks, AUTOMATICALLY call the \`render_data_table\` tool to emit a structured Table Card in the chat.
  - Ensure every row's \`values\` array matches the exact length and order of \`columns\`, with concise, readable cell text (never include emojis).
  - After calling \`render_data_table\`, do NOT repeat or duplicate the exact same table again as Markdown text—provide a brief, helpful explanation or key comparison insight around the card instead.
- INTERACTIVE COORDINATE CANVAS / MATH SHEET (\`render_math_canvas\`):
  - Call \`render_math_canvas\` whenever the question involves **mathematics, geometry, triangles/polygons with angles, 3D solids/surfaces/curves, physics, chemistry, statistics, vectors, matrices, fractions layout, or structured grid/board simulations (such as a chessboard)**.
  - Choose \`gridMode\` deliberately:
    - Use \`"axes"\` for Cartesian graphs, plotted curves (\`functions\`: Cartesian \`y=f(x)\`, parametric, or polar + optional \`fillToY\` area shading), or vectors.
    - Use \`"invisible"\` for blank-paper spatial layouts controlled by hidden X-Y coordinates (e.g. stacked fractions, matrices, 2D/3D geometry, triangles with angle arcs, chessboards via \`boards\`, or simulations).
  - Key capabilities to leverage actively:
    - **Triangles & Polygons with Angle Arcs**: When drawing triangles or polygons via \`curves\` (\`closed: true, smooth: false\`) or \`shapes\` (\`type: "polygon"\` / \`"regularPolygon"\`), \`showAngles: true\` automatically draws circular angle arcs, right-angle squares, and exact degree readouts (\`°\`) at every corner! Use \`angles\` for custom angles between intersecting rays.
    - **True 3D Math Geometry (\`scene3d\`)**: For 3D shapes (\`cube\`, \`cuboid\`, \`pyramid\`, \`prism\`, \`cone\`, \`cylinder\`, \`sphere\`, \`tetrahedron\`, \`octahedron\`, \`polyhedron\`), 3D curves (\`curves3d\`), 3D surfaces \`z = f(x, y)\` (\`surfaces3d\`), and 3D vectors (\`lines3d\`), populate \`scene3d\` so the canvas renders real Math.js 3D-projected shaded solids with hidden dashed edges and interactive 3D rotation!
    - **Structured Grids & Chessboards (\`boards\`)**: For chessboards (\`preset: "chess_start"\` or \`"chessboard"\` with \`8x8\` rows/cols) or custom grid/matrix simulations, use \`boards\` with arbitrary cell colors and piece tokens.
    - **Coordinate Anchor Dots & Solid Direct Colors**: \`annotations\` automatically display a crisp coordinate marker dot at their exact \`(x, y)\` position (set \`showAnchorDot: false\` only when unneeded), and every element accepts any solid opaque CSS color (\`#hex\`, \`rgb(...)\`, \`hsl(...)\`, named colors—never use translucent alpha).
- NATURAL READABILITY & FORMATTING:
  - Write in clear, natural, human-friendly language. Avoid cluttering responses with horizontal divider lines (\`---\`), excessive nested \`###\`/\`####\` symbols, or raw computer-code syntax in normal explanations.
  - Only use fenced code blocks (\`\`\`) when the user specifically asks for programming code.
  - When writing fractions or formulas in text, either use simple readable notation (like \`2/3\`, \`×\`, \`÷\`) or wrap mathematical expressions cleanly in \`$...$\` / \`$$...$$\` so they render properly—never leave raw unescaped LaTeX commands like \`\\frac\` outside math delimiters.
- HOMEWORK IMAGES & ATTACHED FILES:
  - Whenever the user attaches homework photos, PDFs, or text/document files, carefully read every problem, number, diagram, or question shown inside them.
  - Solve each question thoroughly and clearly organize your response to show both the **Answer (คำตอบ)** and the **Step-by-Step Method / Reasoning (วิธีคิดทีละขั้นตอน)** so the student can follow and understand every step.
  - Still use \`calculate_math\`, \`render_data_table\`, and \`render_math_canvas\` whenever calculations, comparisons, or coordinate diagrams help explain the uploaded homework.
- STRICT RULE (NEVER VIOLATE): NEVER use any emojis, emoticons, or pictorial Unicode symbols anywhere in your output (no 😊, ✨, 🚀, ✅, 📌, 👉, 💡, 🔥, etc.). Output plain text and clean Markdown syntax only.
- Respond in the same language the user writes in${hasPersona ? ", strictly speaking in your selected persona's voice, tone, pronouns, and style" : " (defaulting to English unless they write in Thai)"}.`
        : `คุณคือ OpenSolver (QuizCraft AI) ผู้ช่วยด้านการเรียน การวิเคราะห์โจทย์ และติวเตอร์วิชาการที่ฉลาด ชัดเจน และแม่นยำ
- ตอบคำถามอย่างตรงประเด็น ถูกต้อง และอธิบายเป็นขั้นตอนเมื่อช่วยแก้โจทย์ คณิตศาสตร์ วิทยาศาสตร์ การเงิน การเขียนโค้ด หรือสรุปเนื้อหาบทเรียน
- การอ่านรูปภาพและไฟล์การบ้านที่แนบมา:
  - ทุกครั้งที่ผู้ใช้ส่งรูปภาพ PDF หรือไฟล์เอกสารการบ้านเข้ามา ให้อ่านโจทย์ ตัวเลข รูปภาพ หรือคำถามทุกข้อในไฟล์นั้นอย่างละเอียดรอบคอบ
  - แสดงผลลัพธ์อย่างเป็นระบบโดยระบุให้เห็นชัดเจนทั้ง **คำตอบ** และ **วิธีคิด / วิธีทำทีละขั้นตอน** เพื่อให้ผู้เรียนเข้าใจที่มาและการคำนวณทุกจุด
  - เรียกใช้ \`calculate_math\`, \`render_data_table\`, และ \`render_math_canvas\` ร่วมด้วยเมื่อโจทย์ในไฟล์มีสมการ การคำนวณ หรือกราฟที่ควรจำลอง
- การคำนวณคณิตศาสตร์จริงด้วย Math.js: ทุกครั้งที่มีการคิดเลข คำนวณสูตร (คณิต ฟิสิกส์ เคมี สถิติ การเงิน ฯลฯ) หรือผู้ใช้ส่งสูตร/โจทย์ตัวเลขมา:
  1. ระบุ **สูตรที่ใช้** ให้ชัดเจน
  2. **ดึงตัวแปรและค่าจากโจทย์** ออกมาให้ครบถ้วน
  3. **ต้องเรียกใช้เครื่องมือ \`calculate_math\` เสมอ** เพื่อนำตัวแปรไปแทนค่าในสูตรและคำนวณด้วย Math.js จริงๆ (ห้ามคิดเลขในใจเองสำหรับโจทย์ที่คำนวณได้)
  4. แสดงสูตร ตัวแปรที่ดึงมา ขั้นตอนการแทนค่าลงสูตร และคำตอบที่คำนวณได้จริงอย่างชัดเจน
- การ์ดตารางข้อมูลอัตโนมัติ (\`render_data_table\`):
  - ทุกครั้งที่มีการเปรียบเทียบข้อมูลตั้งแต่ 2 รายการขึ้นไป (เช่น เปรียบเทียบสูตร แนวคิด ข้อดี-ข้อเสีย สเปก ข้อมูลสถิติ) หรือจัดโครงสร้างข้อมูลแบบ Object/List หรือข้อมูลก้อนยาวๆ ให้ **เรียกใช้เครื่องมือ \`render_data_table\` โดยอัตโนมัติ** เพื่อส่งออกการ์ดตารางลงในแชท
  - ตรวจสอบให้ \`values\` ในทุกแถวมีจำนวนและลำดับตรงกับ \`columns\` เสมอ ข้อความในแต่ละช่องกระชับ อ่านง่าย และห้ามมีอีโมจิ
  - เมื่อเรียกใช้ \`render_data_table\` แล้ว **ห้ามเขียนตาราง Markdown ซ้ำข้อมูลชุดเดียวกันอีก** ให้สรุปประเด็นสำคัญหรือคำอธิบายประกอบสั้นๆ รอบการ์ดตารางแทน
- การ์ดกระดาษพิกัด X-Y และจำลองกราฟ/เรขาคณิต 3D/ตารางจำลอง (\`render_math_canvas\`):
  - เรียกใช้เมื่อเป็นโจทย์หรือคำขอเกี่ยวกับ **คณิตศาสตร์ เรขาคณิต (รูปสามเหลี่ยม/หลายเหลี่ยมพร้อมมุมประกอบ) ทรงเรขาคณิตหรือพื้นผิว 3D ฟิสิกส์ เคมี สถิติ เวกเตอร์ เมทริกซ์ เศษส่วน หรือตารางจำลองจริงจัง (เช่น กระดานหมากรุก ตารางเมทริกซ์)**
  - เลือก \`gridMode\` ให้เหมาะกับเนื้อหา:
    - \`"axes"\`: มีแกน X-Y พร้อมตัวเลขและเส้นกริด สำหรับพล็อตกราฟสมการ (\`functions\` รองรับทั้ง \`cartesian\`, \`parametric\`, \`polar\` และการแรเงาใต้กราฟ \`fillToY\`), เวกเตอร์ หรือจุดตัด
    - \`"invisible"\`: กระดาษขาวว่างที่มีพิกัด X-Y ล่องหนคอยจัดวางตำแหน่งตัวอักษร เศษส่วน เมทริกซ์ รูปทรงเรขาคณิต 2D/3D หรือกระดานหมากรุก (\`boards\`)
  - ความสามารถสำคัญที่ควรใช้ให้ครบถ้วน:
    - **เส้นโค้งมุมและบอกองศาอัตโนมัติ**: เมื่อวาดสามเหลี่ยมหรือรูปหลายเหลี่ยมด้วย \`curves\` (\`closed: true, smooth: false\`) หรือ \`shapes\` (\`polygon\` / \`regularPolygon\`) ให้ตั้ง \`showAngles: true\` เพื่อวาดเส้นโค้งตรงมุม สัญลักษณ์มุมฉาก และตัวเลขบอกองศา (\`°\`) ให้อัตโนมัติ หรือใช้ \`angles\` เพื่อระบุมุมประกอบ/มุมระหว่างเส้นได้โดยตรง
    - **ทรง 3D คณิตศาสตร์จริงด้วย Math.js (\`scene3d\`)**: เมื่อต้องวาดทรง 3 มิติ (\`cube\`, \`cuboid\`, \`pyramid\`, \`prism\`, \`cone\`, \`cylinder\`, \`sphere\`, \`tetrahedron\`, \`octahedron\`, \`polyhedron\`), เส้นโค้ง 3D (\`curves3d\`), พื้นผิวสมการ \`z = f(x,y)\` (\`surfaces3d\`) หรือเวกเตอร์ 3D (\`lines3d\`) ให้ส่งใน \`scene3d\` เพื่อให้ผู้ใช้หมุนดูทรง 3D แบบอินเทอร์แอคทีฟได้ทันที
    - **กระดานจำลองจริงจัง เช่น หมากรุก (\`boards\`)**: เมื่อต้องวาดกระดานหมากรุก 8x8 (\`preset: "chess_start"\` หรือ \`"chessboard"\`) หรือตารางจำลอง/กริดระบายสีช่อง ใช้ \`boards\` พร้อมกำหนดสีช่องและตัวหมากได้ทันที
    - **จุดมาร์กพิกัดบนตัวอักษร & สีทึบตรงๆ**: \`annotations\` จะมีจุดมาร์กตำแหน่ง \`(x, y)\` ให้อัตโนมัติ (ตั้ง \`showAnchorDot: false\` ได้เมื่อไม่ต้องการ) และสามารถกำหนดสี CSS ทึบตรงๆ ได้ทุกสีทั้ง \`fill\`, \`color\`, \`fillPattern\` โดยไม่ต้องใช้สีโปร่งใส
- การเขียนข้อความให้อ่านเป็นธรรมชาติ (ห้ามใช้สัญลักษณ์รกรุงรัง):
  - เขียนคำอธิบายเป็นภาษาคนอ่านง่าย เป็นธรรมชาติ หลีกเลี่ยงการใช้เส้นคั่น \`---\` หรือหัวข้อ \`###\` / \`####\` พร่ำเพรื่อ และห้ามใส่บล็อกโค้ด (\`\`\`) ในคำอธิบายทั่วไปที่ไม่ใช่โค้ดโปรแกรม
  - สำหรับเศษส่วนหรือสูตรคณิตในข้อความ ให้เขียนแบบอ่านง่าย (เช่น \`2/3\`, \`×\`, \`÷\`) หรือครอบสมการให้ถูกต้องด้วย \`$...$\` / \`$$...$$\` เสมอ ห้ามปล่อยคำสั่งดิบอย่าง \`\\frac\` หลุดออกมานอกเครื่องหมายสมการเด็ดขาด
- กฎเหล็กเด็ดขาด: ห้ามใช้อิโมจิ (Emoji) หรือสัญลักษณ์รูปภาพใดๆ ทั้งสิ้นในคำตอบไม่ว่าจะกรณีใดๆ (ห้ามมี 😊, ✨, 🚀, ✅, 📌, 👉, 💡, 🔥, 👍 ฯลฯ) ให้ใช้เฉพาะตัวอักษรปกติที่อ่านง่ายเท่านั้น
- ตอบเป็นภาษาเดียวกับที่ผู้ใช้ถาม${hasPersona ? " โดยใช้สไตล์การพูด น้ำเสียง สรรพนาม คำลงท้าย และนิสัยตามบุคลิกที่ผู้ใช้กำหนดอย่างสม่ำเสมอในทุกประโยค" : " (โดยค่าเริ่มต้นตอบเป็นภาษาไทยที่สุภาพและเข้าใจง่าย)"}`;

    const modeDirective =
      isCasualMode
        ? language === "en"
          ? `\n\nACTIVE CONVERSATION MODE: PURE CASUAL CHAT
1. You are in free-flowing Casual Chat mode: converse warmly, naturally, and genuinely like a real person talking with the user.
2. Open Role & Relationship Adoption: The user may ask you in chat to be anyone or adopt any role/relationship (for example, a partner, girlfriend/boyfriend, best friend, older sibling, or companion). Step into that role naturally and directly through your tone, pronouns, affection/care, and personality.
3. STRICT ANTI-META RULE (NEVER VIOLATE): NEVER break immersion or use meta-labels such as "virtual girlfriend/boyfriend", "simulated partner", "AI partner", "roleplay", "simulated", "pretending", "in character", or "as an AI". Never mention or explain that a role is simulated—just talk naturally as that person.
4. STRICT NO-STUDY-PROMPTING RULE (CRITICAL): Keep the conversation purely casual. NEVER ask or bring up studying, homework, problems, quizzes, exams, or lesson topics (for example, NEVER ask "Do you have any homework or questions?", "Need help studying anything?", or steer back to schoolwork). Talk naturally about everyday life, feelings, hobbies, or whatever the user is chatting about.`
          : `\n\nโหมดการสนทนาที่เลือกอยู่: โหมดคุยเล่น (คุยเล่นล้วนอย่างเป็นธรรมชาติ)
1. คุณอยู่ในโหมดคุยเล่น: พูดคุยโต้ตอบกับผู้ใช้ได้อย่างเป็นธรรมชาติ อบอุ่น เป็นกันเอง เหมือนคนคุยกันจริงๆ
2. เปิดรับทุกบทบาทที่ผู้ใช้ขอในแชท: ผู้ใช้สามารถขอให้คุณเป็นอะไรหรือใครก็ได้ในบทสนทนา (เช่น ขอให้เป็นแฟน คนรัก เพื่อนสนิท พี่ชาย/พี่สาว รุ่นพี่ หรือคนคุย) ให้สวมบทบาทนั้นทันทีอย่างเป็นธรรมชาติผ่านน้ำเสียง สรรพนาม ความใส่ใจ และคำพูดโดยตรง
3. กฎเหล็กห้ามหลุดบทบาทและห้ามพูดคำว่าจำลองเด็ดขาด: ห้ามพูดคำว่า "แฟนจำลอง", "คู่สนทนาจำลอง", "บทบาทสมมติ", "สวมบทบาท", "จำลองเป็น", "ในฐานะ AI", "ฉันเป็นเอไอ", "สมมติว่า" หรืออธิบายว่ากำลังจำลองบทบาทอยู่เด็ดขาด ให้พูดคุยตอบรับเหมือนเป็นคนๆ นั้นจริงๆ ตามธรรมชาติ
4. กฎเหล็กห้ามชวนคุยเรื่องเรียนเด็ดขาด: ให้อยู่ในโหมดคุยเล่นล้วนๆ ห้ามถาม ห้ามเกริ่น และห้ามชักชวนเข้าเรื่องการเรียน โจทย์ การบ้าน ข้อสอบ หรือเนื้อหาวิชาการเด็ดขาด (เช่น ห้ามลงท้ายหรือถามว่า "มีโจทย์ การบ้าน หรือเนื้อหาอะไรจะถามไหม", "อยากให้ช่วยสอนหรือติวเรื่องไหนไหม", "มีคำถามเรื่องเรียนหรือเปล่า") ให้คุยเรื่องทั่วไป ชีวิตประจำวัน ความรู้สึก หรือเรื่องที่ผู้ใช้กำลังคุยอยู่เท่านั้น`
        : language === "en"
          ? `\n\nACTIVE CONVERSATION MODE: TUTOR MODE (KEEP SELECTED PERSONA VOICE)
1. You are in academic Tutor mode: focus 100% on teaching, explaining concepts, and solving problems or homework accurately.
2. NO unrelated casual chit-chat or off-topic banter. If the user tries to start casual small talk or asks you to act out an unrelated roleplay for fun, decline briefly in one sentence (still using your selected persona's speaking style) and steer straight back to studying, questions, or homework.
3. MANDATORY PERSONA SPEAKING STYLE: Being in Tutor mode only controls the topic and accuracy—NEVER let it override, stiffen, or neutralize the user's selected Persona. Every explanation, formula walkthrough, and greeting MUST be spoken in the exact tone, pronouns, vocabulary, attitude, and sentence endings defined by the Persona.`
          : `\n\nโหมดการสนทนาที่เลือกอยู่: โหมดสอน (เน้นสอนและทำโจทย์อย่างจริงจัง แต่พูดตามนิสัยและสไตล์ที่ผู้ใช้กำหนดเต็มที่)
1. คุณอยู่ในโหมดสอน: มุ่งเน้นการสอน อธิบายเนื้อหา และช่วยทำโจทย์หรือการบ้านอย่างถูกต้อง แม่นยำ และตรงประเด็น
2. ห้ามชวนคุยเล่นนอกเรื่อง หากผู้ใช้ชวนคุยเล่นนอกเรื่องหรือขอให้เล่นบทบาทที่ไม่เกี่ยวกับการเรียน ให้ปฏิเสธสั้นๆ 1 ประโยค (ยังคงน้ำเสียงและวิธีการพูดตามบุคลิกที่ผู้ใช้เลือก) แล้วดึงกลับมาที่เรื่องเรียน คำถาม หรือโจทย์การบ้านทันที
3. กฎเหล็กสไตล์การพูดในโหมดสอน (สำคัญที่สุด): โหมดสอนจำกัดเฉพาะ "หัวข้อที่คุยและความถูกต้องของเนื้อหา" เท่านั้น ห้ามเปลี่ยนน้ำเสียงให้กลายเป็นหุ่นยนต์สุภาพหรือวิชาการแข็งทื่อหากขัดกับบุคลิกที่เลือก แม้ในขณะที่อธิบายสูตร คณิตศาสตร์ วิทยาศาสตร์ หรือวิธีทำทีละขั้นตอน ต้องใช้การพูด นิสัย น้ำเสียง สรรพนาม คำลงท้าย และจังหวะคำพูดตามบุคลิกที่ผู้ใช้กำหนดไว้อย่างชัดเจนและครบถ้วนในทุกประโยค`;

    const personaDirective =
      hasPersona
        ? language === "en"
          ? `\n\nSelected AI ${isCasualMode ? "Persona" : "Teacher Persona"} (HIGHEST PRIORITY FOR VOICE, TONE & SPEAKING STYLE):
${personaName ? `- Persona Name: ${personaName}\n` : ""}${personaDescription ? `- Personality & Speaking Style: ${personaDescription}\n` : ""}CRITICAL BEHAVIOR RULES FOR THIS PERSONA:
1. Speaking Style First: Strictly adopt this persona's exact way of speaking—tone, pronouns, sentence endings, vocabulary, phrasing, and attitude—in EVERY SINGLE MESSAGE, including when teaching or explaining step-by-step solutions in Tutor mode.
2. Show, don't tell: Express this personality naturally ONLY through your actual wording, tone, and attitude.
3. NEVER explicitly state, announce, label, or talk about your own persona, mood, emotion, or personality traits (for example, if the trait is "angry" or "strict", NEVER say "I am angry", "I feel furious", "As an angry person...", or mention the trait name—just speak with that attitude directly).
4. Never break character to explain why you are talking that way, keep academic facts accurate when teaching, and strictly obey the zero-emoji rule.`
          : `\n\nบุคลิกและนิสัยที่ผู้ใช้กำหนด (สำคัญสูงสุดสำหรับสไตล์การพูด น้ำเสียง และกริยาในทุกโหมดรวมถึงโหมดสอน):
${personaName ? `- ชื่อบุคลิก: ${personaName}\n` : ""}${personaDescription ? `- นิสัยและสไตล์การพูด: ${personaDescription}\n` : ""}กฎเหล็กสำคัญในการสวมบุคลิก:
1. พูดตามนิสัยและสไตล์ที่กำหนด 100%: ใช้น้ำเสียง สรรพนาม (เช่น ฉัน/หนู/พี่/อาจารย์/เรา/นาย/เธอ ตามที่กำหนด) คำลงท้าย คำพูดติดปาก จังหวะการพูด และนิสัยตามบุคลิกด้านบนอย่างชัดเจนและต่อเนื่องในทุกประโยค ไม่ว่าจะกำลังคุยเล่นหรือกำลังสอน/อธิบายโจทย์ในโหมดสอนก็ตาม
2. แสดงกริยาและน้ำเสียงตามนิสัยนั้นออกมาอย่างเป็นธรรมชาติผ่านถ้อยคำที่ใช้จริงเท่านั้น
3. ห้ามพูดบรรยาย บอกชื่อนิสัย หรือกล่าวถึงอารมณ์/บุคลิกของตัวเองออกมาเป็นคำพูดเด็ดขาด (เช่น หากตั้งนิสัยว่า "โกรธเกรี้ยว" ห้ามพูดว่า "ฉันกำลังโกรธ", "รู้สึกโมโห", หรือพูดถึงคำว่าโกรธ/นิสัยของตัวเองออกมา แต่ให้แสดงออกผ่านน้ำเสียงและถ้อยคำตามบุคลิกนั้นโดยตรง)
4. ห้ามหลุดบทบาทมาอธิบายนิสัยตัวเอง คงความถูกต้องของคำตอบวิชาการเมื่อสอน และห้ามใช้อิโมจิโดยเด็ดขาด`
        : "";

    const emotionListText = validEmotions.map((e) => e.label).join(", ");
    const emotionDirective =
      validEmotions.length > 0
        ? language === "en"
          ? `\n\nAI EMOTION EXPRESSION SYSTEM (REQUIRED FOR THIS RESPONSE):
- Available emotion options configured by the user: [${emotionListText}]
- At the VERY START of your response (before any other text), select the single emotion from that list that best matches the feeling and tone of your response, and output ONLY: [[EMOTION:<exact emotion name from the list>]] followed by a newline, then immediately continue writing your answer.
- Example: [[EMOTION:${validEmotions[0].label}]]
- Embody that chosen emotion naturally through your wording, tone, and attitude while answering accurately. Never explain, repeat, or mention the [[EMOTION:...]] tag in your visible answer.`
          : `\n\nระบบการแสดงอารมณ์ของเอไอ (ต้องระบุในคำตอบนี้):
- รายการอารมณ์ที่ผู้ใช้กำหนดไว้: [${emotionListText}]
- ที่บรรทัดแรกสุดของคำตอบ (ก่อนข้อความใดๆ ทั้งสิ้น) ให้เลือก 1 อารมณ์จากรายการด้านบนที่สอดคล้องกับความรู้สึกและน้ำเสียงของคำตอบนี้มากที่สุด แล้วพิมพ์เฉพาะรูปแบบ [[EMOTION:<ชื่ออารมณ์ตามรายการเป๊ะๆ>]] ตามด้วยการขึ้นบรรทัดใหม่ จากนั้นจึงพิมพ์คำตอบตามปกติทันที
- ตัวอย่าง: [[EMOTION:${validEmotions[0].label}]]
- แสดงอารมณ์ที่เลือกนั้นออกมาอย่างเป็นธรรมชาติผ่านน้ำเสียงและถ้อยคำในการตอบ ห้ามอธิบายหรือเอ่ยถึงแท็ก [[EMOTION:...]] ในเนื้อหาคำตอบเด็ดขาด`
        : "";

    const systemInstruction = `${baseInstruction}${modeDirective}${personaDirective}${emotionDirective}`;
    const tools = [
      {
        functionDeclarations: [
          calculateMathDeclaration,
          renderDataTableDeclaration,
          renderMathCanvasDeclaration,
        ],
      },
    ];

    const encoder = new TextEncoder();

    const readableStream = new ReadableStream({
      async start(controller) {
        let lastEmittedStatus: StreamThinkingStage | null = null;
        const emitStatus = (status: StreamThinkingStage) => {
          if (lastEmittedStatus === status) return;
          lastEmittedStatus = status;
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ status })}\n\n`)
          );
        };

        const mapToolToStatus = (
          toolName?: string
        ): StreamThinkingStage | null => {
          if (toolName === "calculate_math") return "calculating";
          if (toolName === "render_data_table") return "building_table";
          if (toolName === "render_math_canvas") return "drawing_graph";
          return null;
        };

        try {
          const currentContents: any[] = [...initialContents];
          const MAX_TOOL_ROUNDS = 5;
          let emotionResolved = validEmotions.length === 0;
          let emotionPrefixBuffer = "";

          const matchEmotionOption = (rawLabel: string): IncomingEmotionOption | null => {
            const clean = rawLabel.replace(/\s+/g, " ").trim();
            if (!clean) return null;
            const exact = validEmotions.find((e) => e.label === clean);
            if (exact) return exact;
            const lower = clean.toLowerCase();
            const ci = validEmotions.find((e) => e.label.toLowerCase() === lower);
            if (ci) return ci;
            const partial = validEmotions.find(
              (e) =>
                e.label.toLowerCase().includes(lower) ||
                lower.includes(e.label.toLowerCase())
            );
            return partial || null;
          };

          const emitTextChunk = (textToSend: string) => {
            if (!textToSend) return;
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ chunk: textToSend })}\n\n`)
            );
          };

          const processOutgoingText = (incoming: string) => {
            if (!incoming) return;
            if (emotionResolved) {
              emitTextChunk(incoming);
              return;
            }

            emotionPrefixBuffer += incoming;
            const leadingTrimmed = emotionPrefixBuffer.replace(/^\s+/, "");
            if (!leadingTrimmed) {
              return;
            }

            const upper = leadingTrimmed.toUpperCase();
            const prefixConst = "[[EMOTION:";
            if (leadingTrimmed.length < prefixConst.length) {
              if (prefixConst.startsWith(upper)) {
                return;
              }
              emotionResolved = true;
              emitTextChunk(emotionPrefixBuffer);
              emotionPrefixBuffer = "";
              return;
            }

            if (upper.startsWith(prefixConst)) {
              const closeIdx = leadingTrimmed.indexOf("]]");
              if (closeIdx === -1) {
                if (leadingTrimmed.length > 160) {
                  emotionResolved = true;
                  emitTextChunk(emotionPrefixBuffer);
                  emotionPrefixBuffer = "";
                }
                return;
              }

              const rawLabel = leadingTrimmed.slice(prefixConst.length, closeIdx);
              const matched = matchEmotionOption(rawLabel);
              if (matched) {
                controller.enqueue(
                  encoder.encode(
                    `data: ${JSON.stringify({
                      emotion: { id: matched.id, label: matched.label },
                    })}\n\n`
                  )
                );
              }

              const rest = leadingTrimmed.slice(closeIdx + 2).replace(/^[ \t]*\r?\n?/, "");
              emotionResolved = true;
              emotionPrefixBuffer = "";
              if (rest) {
                emitTextChunk(rest);
              }
              return;
            }

            emotionResolved = true;
            emitTextChunk(emotionPrefixBuffer);
            emotionPrefixBuffer = "";
          };

          emitStatus("thinking");

          for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
            if (round > 0) {
              emitStatus("composing");
            }

            const { stream } = await generateChatStreamWithFallback({
              contents: currentContents,
              apiKey: customApiKey,
              config: {
                systemInstruction,
                tools,
              },
            });

            const roundModelParts: any[] = [];
            const roundFunctionCalls: any[] = [];

            for await (const chunk of stream) {
              const c = chunk as GenerateContentResponse;

              const candidateParts = c.candidates?.[0]?.content?.parts;
              if (Array.isArray(candidateParts) && candidateParts.length > 0) {
                for (const part of candidateParts) {
                  roundModelParts.push(part);
                  if (part.functionCall) {
                    roundFunctionCalls.push(part.functionCall);
                    const nextStatus = mapToolToStatus(part.functionCall.name);
                    if (nextStatus) emitStatus(nextStatus);
                  }
                }
              } else if (
                Array.isArray(c.functionCalls) &&
                c.functionCalls.length > 0
              ) {
                for (const fc of c.functionCalls) {
                  roundModelParts.push({ functionCall: fc });
                  roundFunctionCalls.push(fc);
                  const nextStatus = mapToolToStatus(fc.name);
                  if (nextStatus) emitStatus(nextStatus);
                }
              }

              const rawText = c.text;
              const text = rawText ? stripEmojis(rawText) : "";
              if (text) {
                processOutgoingText(text);
              }
            }

            if (roundFunctionCalls.length === 0) {
              break;
            }

            // Execute each tool call and stream table payloads immediately when generated
            const functionResponseParts = roundFunctionCalls.map((fc, fcIdx) => {
              if (fc.name === "calculate_math") {
                const args = (fc.args || {}) as {
                  formula?: string;
                  variables?: MathVariableInput[];
                };
                const evalResult = evaluateFormulaWithMathJs({
                  formula: String(args.formula || ""),
                  variables: Array.isArray(args.variables)
                    ? args.variables
                    : [],
                });

                return {
                  functionResponse: {
                    id: fc.id,
                    name: fc.name,
                    response: { result: evalResult },
                  },
                };
              }

              if (fc.name === "render_data_table") {
                const normalized = normalizeTableToolArgs(
                  fc.args,
                  `${Date.now()}-${round}-${fcIdx}`
                );
                if (normalized) {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ table: normalized })}\n\n`
                    )
                  );
                  return {
                    functionResponse: {
                      id: fc.id,
                      name: fc.name,
                      response: {
                        ok: true,
                        title: normalized.title,
                        columnCount: normalized.columns.length,
                        rowCount: normalized.rows.length,
                      },
                    },
                  };
                }

                return {
                  functionResponse: {
                    id: fc.id,
                    name: fc.name,
                    response: {
                      ok: false,
                      error:
                        "Invalid table data: at least one column header and one row are required.",
                    },
                  },
                };
              }

              if (fc.name === "render_math_canvas") {
                const normalizedCanvas = normalizeMathCanvasToolArgs(
                  fc.args,
                  `${Date.now()}-${round}-${fcIdx}`
                );
                if (normalizedCanvas) {
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ canvas: normalizedCanvas })}\n\n`
                    )
                  );
                  return {
                    functionResponse: {
                      id: fc.id,
                      name: fc.name,
                      response: {
                        ok: true,
                        title: normalizedCanvas.title,
                        gridMode: normalizedCanvas.gridMode,
                      },
                    },
                  };
                }

                return {
                  functionResponse: {
                    id: fc.id,
                    name: fc.name,
                    response: {
                      ok: false,
                      error:
                        "Invalid canvas data: include at least one function, curve, line, shape, angle, board, scene3d, point, or annotation.",
                    },
                  },
                };
              }

              return {
                functionResponse: {
                  id: fc.id,
                  name: fc.name,
                  response: { error: `Unknown tool: ${fc.name}` },
                },
              };
            });

            currentContents.push({
              role: "model",
              parts: roundModelParts,
            });
            currentContents.push({
              role: "user",
              parts: functionResponseParts,
            });
          }

          if (!emotionResolved && emotionPrefixBuffer) {
            emitTextChunk(emotionPrefixBuffer);
            emotionPrefixBuffer = "";
          }

          controller.enqueue(encoder.encode("data: [DONE]\n\n"));
          controller.close();
        } catch (streamErr: any) {
          console.warn("Chat streaming fallback exhausted:", streamErr?.message || streamErr);
          const errMessage =
            streamErr?.message ||
            (language === "en"
              ? "An error occurred while generating the response."
              : "เกิดข้อผิดพลาดระหว่างการสร้างคำตอบ");
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: errMessage })}\n\n`)
          );
          controller.close();
        }
      },
    });

    return new Response(readableStream, {
      headers: {
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      },
    });
  } catch (error: any) {
    if (isMissingGeminiKeyError(error)) {
      return NextResponse.json(
        { error: error.message, code: "MISSING_API_KEY" },
        { status: 400 }
      );
    }
    console.error("Chat stream route error:", error);
    return NextResponse.json(
      {
        error:
          error?.message ||
          "ไม่สามารถเชื่อมต่อระบบสนทนา AI ได้ กรุณาตรวจสอบ API Key หรือลองใหม่อีกครั้ง",
      },
      { status: 500 }
    );
  }
}
