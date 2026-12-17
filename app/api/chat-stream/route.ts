import { NextRequest, NextResponse } from "next/server";
import {
  FinishReason,
  FunctionCallingConfigMode,
  FunctionDeclaration,
  GenerateContentResponse,
  ThinkingLevel,
  Type,
} from "@google/genai";
import {
  generateChatStreamWithFallback,
  hasGeminiApiKey,
  MissingGeminiKeyError,
  isMissingGeminiKeyError,
  TEXT_MODELS,
} from "@/lib/gemini";
import {
  evaluateFormulaWithMathJs,
  MathVariableInput,
} from "@/lib/math-evaluator";
import { normalizeTableToolArgs } from "@/lib/structured-table";
import { normalizeMathCanvasToolArgs } from "@/lib/math-canvas";
import {
  extractLeakedToolPayloadsFromText,
  normalizeMistakeReviewToolArgs,
  tryConvertTableToMistakeReview,
} from "@/lib/mistake-review";
import {
  resolveRequestAuditContext,
  recordAndNotifyAiUsage,
  requireAuthenticatedAiRequest,
} from "@/lib/server-usage-audit";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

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

const renderMistakeReviewDeclaration: FunctionDeclaration = {
  name: "render_mistake_review",
  description:
    "Render a clean monochrome mistake-and-answer explanation card in the chat UI showing what was answered wrong vs what is correct, along with explanations and monochrome icons. ALWAYS call this tool whenever reviewing a quiz, exam, test results, or study history where the user made mistakes or asks what was right or wrong.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description:
          "Concise title for the mistake explanation card (no emojis).",
      },
      items: {
        type: Type.ARRAY,
        description:
          "Ordered list of reviewed questions/items showing what was wrong, what is right, and the explanation.",
        items: {
          type: Type.OBJECT,
          properties: {
            questionNumber: {
              type: Type.STRING,
              description: "Question number or short index (e.g. '1', '2').",
            },
            topic: {
              type: Type.STRING,
              description: "The question text or core concept.",
            },
            userWrongAnswer: {
              type: Type.STRING,
              description: "What the user answered wrongly or misunderstood.",
            },
            correctAnswer: {
              type: Type.STRING,
              description: "The accurate right answer.",
            },
            explanation: {
              type: Type.STRING,
              description:
                "Clear explanation of why the wrong answer is incorrect and why the correct answer is right.",
            },
            isCorrect: {
              type: Type.BOOLEAN,
              description:
                "Optional: true only if including an item answered correctly; false or omitted for wrong items.",
            },
          },
          required: [
            "questionNumber",
            "topic",
            "userWrongAnswer",
            "correctAnswer",
            "explanation",
          ],
        },
      },
      summary: {
        type: Type.STRING,
        description: "Optional brief concluding note below the card.",
      },
    },
    required: ["title", "items"],
  },
};

const dynStepProps = {
  step: {
    type: Type.NUMBER,
    description:
      "Optional teaching step (1-based). The item is shown only once the learner reaches this step. Omit to show it from the start.",
  },
  untilStep: {
    type: Type.NUMBER,
    description:
      "Optional: hide the item again when the learner reaches this step (use to replace an earlier drawing).",
  },
};

const dynBindProps = {
  ...dynStepProps,
  bind: {
    type: Type.ARRAY,
    description:
      "Optional live formulas that move/resize this item. Each string is 'field=expression' using slider parameter names and the animation clock T, e.g. 'x=v*cos(a)*T', 'y=v*sin(a)*T-4.9*T^2'. The static field values are still required as the starting pose. Only numeric fields can be bound (points: x,y,radius; lines: x1,y1,x2,y2; shapes: x,y,r,rx,ry,width,height,rotationDeg,startAngleDeg,endAngleDeg; curves/polygon vertices: 'points.0.x'; angles: startAngleDeg,endAngleDeg,'vertex.x','p1.y'; annotations: x,y). Text in 'label' or annotation 'content' may embed live numbers as @{expression|decimals}, e.g. 'v = @{v|1} m/s'.",
    items: { type: Type.STRING },
  },
};

const renderMathCanvasDeclaration: FunctionDeclaration = {
  name: "render_math_canvas",
  description:
    "Render an interactive, zoomable invisible or gridded X-Y canvas for plotting graphs/curves, drawing lines/vectors, filling solid opaque colors & patterns, building math grids/matrices/value tables (with populated cells), annotating angles & degrees, and projecting 3D geometry & surfaces. Can also act as an interactive teaching simulation: learner sliders (params), a play/pause time clock (animation), step-by-step reveal (steps), live formulas that move objects (bind) and live computed values (readouts). Call for mathematics, geometry, graphs, drawings with colors/lines, triangles/angles, 3D shapes or surfaces, physics, vectors, matrices, fractions layout, spatial diagrams, or simulations. For text/history timelines or prose comparison tables, use render_data_table instead.",
  parameters: {
    type: Type.OBJECT,
    properties: {
      title: {
        type: Type.STRING,
        description: "Clear concise title for the canvas sheet (no emojis).",
      },
      subject: {
        type: Type.STRING,
        description: "Academic subject (e.g. 'Mathematics', 'Geometry', '3D Geometry', 'Calculus', 'Linear Algebra', 'Physics', 'Statistics', 'Diagram').",
      },
      gridMode: {
        type: Type.STRING,
        description:
          "'invisible' for blank paper with hidden X-Y coordinate positioning (ideal for plotting curves/drawings/tables/grids/shapes/3D geometry without visible axes), 'faint' for subtle dotted coordinate guides, or 'axes' for a full Cartesian X-Y coordinate plane with ticks and arrows.",
      },
      canvasHeight: {
        type: Type.STRING,
        description: "'compact', 'standard', or 'tall' depending on vertical space needed.",
      },
      equalAspect: {
        type: Type.BOOLEAN,
        description: "Optional: true enforces 1:1 X/Y proportions so circles, squares, angles, and 3D solids are never stretched.",
      },
      backgroundColor: {
        type: Type.STRING,
        description: "Optional paper background color (any solid CSS color like '#FFFFFF', '#FAF9F5', 'rgb(...)').",
      },
      showAnnotationDots: {
        type: Type.BOOLEAN,
        description: "Default true: renders a crisp coordinate marker dot at each annotation's exact (x, y) point.",
      },
      xMin: {
        type: Type.NUMBER,
        description: "Left bound of X coordinate space (auto-fitted if omitted).",
      },
      xMax: {
        type: Type.NUMBER,
        description: "Right bound of X coordinate space (auto-fitted if omitted).",
      },
      yMin: {
        type: Type.NUMBER,
        description: "Bottom bound of Y coordinate space (auto-fitted if omitted).",
      },
      yMax: {
        type: Type.NUMBER,
        description: "Top bound of Y coordinate space (auto-fitted if omitted).",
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
        description: "Mathematical functions plotted via Math.js: Cartesian y=f(x), Parametric (x(t), y(t)), or Polar r(theta), with optional solid/patterned area fill.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynStepProps,
            kind: { type: Type.STRING, description: "'cartesian' (default), 'parametric', or 'polar'." },
            expr: {
              type: Type.STRING,
              description: "Math.js expression in x (for cartesian), e.g. 'x^2 - 4', 'sin(x)', 'log(x)', '1/x'.",
            },
            xExpr: { type: Type.STRING, description: "Parametric x(t), e.g. '3*cos(t)'." },
            yExpr: { type: Type.STRING, description: "Parametric y(t), e.g. '2*sin(t)'." },
            rExpr: { type: Type.STRING, description: "Polar r(theta), e.g. '4*cos(3*theta)'." },
            xMin: { type: Type.NUMBER, description: "Optional start x." },
            xMax: { type: Type.NUMBER, description: "Optional end x." },
            tMin: { type: Type.NUMBER, description: "Optional start parameter t/theta." },
            tMax: { type: Type.NUMBER, description: "Optional end parameter t/theta." },
            color: { type: Type.STRING, description: "Any solid CSS color e.g. '#0284C7', '#DC2626', 'hsl(210, 90%, 50%)'." },
            strokeWidth: { type: Type.NUMBER },
            dashed: { type: Type.BOOLEAN, description: "Optional dashed stroke." },
            fillToY: { type: Type.NUMBER, description: "Shade area between curve and y = fillToY (e.g. 0)." },
            fillToExpr: { type: Type.STRING, description: "Shade area between expr and another curve y2 = fillToExpr." },
            fillColor: { type: Type.STRING, description: "Optional solid opaque area fill color (e.g. '#BAE6FD')." },
            fillPattern: { type: Type.STRING, description: "'solid', 'hatched', 'dots', or 'crosshatch'." },
            label: { type: Type.STRING, description: "Optional equation label." },
          },
        },
      },
      curves: {
        type: Type.ARRAY,
        description: "Smooth spline curves, freeform paths, or closed polygons defined by (x, y) points. Closed non-smooth polygons (smooth: false, closed: true) automatically show interior angle arcs and degree labels unless showAngles: false.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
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
            strokeWidth: { type: Type.NUMBER },
            dashed: { type: Type.BOOLEAN },
            arrowStart: { type: Type.BOOLEAN },
            arrowEnd: { type: Type.BOOLEAN },
            showAngles: { type: Type.BOOLEAN, description: "Auto-draw interior angle arcs and degree labels at every vertex of a closed polygon." },
            showVertices: { type: Type.BOOLEAN, description: "Render dots at polygon vertices." },
            label: { type: Type.STRING },
          },
          required: ["points"],
        },
      },
      lines: {
        type: Type.ARRAY,
        description: "Straight line segments, rays, vectors (arrowEnd: true), division bars, or geometric edges.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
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
          required: ["x1", "y1", "x2", "y2"],
        },
      },
      shapes: {
        type: Type.ARRAY,
        description: "Circles, rectangles, sectors (pie wedges), ellipses, polygons, or regular polygons with solid opaque fills & labels.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
            type: { type: Type.STRING, description: "'circle', 'rect', 'sector', 'ellipse', 'polygon', or 'regularPolygon'." },
            x: { type: Type.NUMBER, description: "Center x (circle/sector/ellipse/regularPolygon) or bottom-left x (rect)." },
            y: { type: Type.NUMBER, description: "Center y (circle/sector/ellipse/regularPolygon) or bottom-left y (rect)." },
            r: { type: Type.NUMBER, description: "Radius (for circle, sector, or regularPolygon)." },
            rx: { type: Type.NUMBER, description: "X radius (for ellipse)." },
            ry: { type: Type.NUMBER, description: "Y radius (for ellipse)." },
            width: { type: Type.NUMBER, description: "Width (for rect)." },
            height: { type: Type.NUMBER, description: "Height (for rect)." },
            cornerRadius: { type: Type.NUMBER, description: "Optional rounded corner radius for rect." },
            sides: { type: Type.NUMBER, description: "Number of sides (for regularPolygon, e.g. 5, 6, 8)." },
            rotationDeg: { type: Type.NUMBER },
            startAngleDeg: { type: Type.NUMBER, description: "Start angle in degrees (for sector)." },
            endAngleDeg: { type: Type.NUMBER, description: "End angle in degrees (for sector)." },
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
            fillPattern: { type: Type.STRING, description: "'solid', 'hatched', 'dots', or 'crosshatch'." },
            strokeWidth: { type: Type.NUMBER },
            showAngles: { type: Type.BOOLEAN, description: "Show interior angle arcs and degrees on polygon/regularPolygon." },
            dashed: { type: Type.BOOLEAN },
            label: { type: Type.STRING, description: "Centered label inside the shape." },
          },
          required: ["type"],
        },
      },
      angles: {
        type: Type.ARRAY,
        description: "Explicit angle arcs with automatic degree calculation and optional shaded sector or 90-degree right-angle square.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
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
            label: { type: Type.STRING, description: "Optional symbol e.g. 'theta' or 'alpha'." },
            showDegrees: { type: Type.BOOLEAN, description: "Default true: auto-renders exact calculated degrees." },
            rightAngleSquare: { type: Type.BOOLEAN, description: "Force 90-degree square corner marker." },
            reflex: { type: Type.BOOLEAN },
          },
          required: ["vertex"],
        },
      },
      boards: {
        type: Type.ARRAY,
        description: "Structured math grids, colored cell grids, Punnett squares, truth tables, bracketed matrices, or small math value tables. Do NOT use for prose/history timelines or empty tables (use render_data_table for text tables). Every table cell must be populated via cells, and cols must match the actual number of columns.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
            x: { type: Type.NUMBER, description: "Bottom-left X (defaults to 0)." },
            y: { type: Type.NUMBER, description: "Bottom-left Y (defaults to 0)." },
            width: { type: Type.NUMBER, description: "Width in coordinate units (defaults to cols)." },
            height: { type: Type.NUMBER, description: "Height in coordinate units (defaults to rows)." },
            rows: { type: Type.NUMBER, description: "Total rows (including header row if style:'table')." },
            cols: { type: Type.NUMBER, description: "Total columns (must match colLabels length if colLabels is given)." },
            style: { type: Type.STRING, description: "'grid', 'table', 'matrix' (with [ ] brackets), or 'checker'." },
            headerRow: { type: Type.BOOLEAN, description: "Style row 0 as a header row (put header text in cells with row:0)." },
            headerFill: { type: Type.STRING },
            headerTextColor: { type: Type.STRING },
            striped: { type: Type.BOOLEAN, description: "Alternate row shading for readability." },
            lightColor: { type: Type.STRING },
            darkColor: { type: Type.STRING },
            borderColor: { type: Type.STRING },
            gridLineColor: { type: Type.STRING },
            showCoordinates: { type: Type.BOOLEAN },
            rowLabels: { type: Type.ARRAY, items: { type: Type.STRING } },
            colLabels: { type: Type.ARRAY, description: "Labels shown outside above the grid/matrix (not needed when row 0 already has header cells).", items: { type: Type.STRING } },
            label: { type: Type.STRING, description: "Optional title displayed above the grid/table." },
            cells: {
              type: Type.ARRAY,
              description: "Cell contents at 0-based (row 0..rows-1 from top, col 0..cols-1 from left). Required for tables so cells are not blank.",
              items: {
                type: Type.OBJECT,
                properties: {
                  row: { type: Type.NUMBER, description: "0-based row index from top (0..rows-1)." },
                  col: { type: Type.NUMBER, description: "0-based column index from left (0..cols-1)." },
                  fill: { type: Type.STRING, description: "Solid cell background color." },
                  text: { type: Type.STRING, description: "Visible text inside this cell." },
                  textColor: { type: Type.STRING },
                  bold: { type: Type.BOOLEAN },
                  highlight: { type: Type.STRING },
                },
                required: ["row", "col"],
              },
            },
          },
          required: ["rows", "cols"],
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
            ...dynBindProps,
            x: { type: Type.NUMBER },
            y: { type: Type.NUMBER },
            color: { type: Type.STRING },
            style: { type: Type.STRING, description: "'filled' or 'hollow'." },
            label: { type: Type.STRING },
          },
          required: ["x", "y"],
        },
      },
      annotations: {
        type: Type.ARRAY,
        description:
          "Text, numbers, fractions, matrices, or equations placed at exact (x, y) positions (with an automatic coordinate anchor marker dot by default; set showAnchorDot: false to hide it). Use isLatex: true for KaTeX formatting.",
        items: {
          type: Type.OBJECT,
          properties: {
            ...dynBindProps,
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
          required: ["x", "y", "content"],
        },
      },
      params: {
        type: Type.ARRAY,
        description:
          "Up to 6 learner-adjustable sliders (e.g. launch angle, mass, a coefficient). Each name is a short identifier (letters/digits/_, max 12 chars; NOT x, y, t, T, theta, e, pi or a math function name). Use the name inside functions' expressions and bind formulas.",
        items: {
          type: Type.OBJECT,
          properties: {
            name: { type: Type.STRING, description: "Identifier used in formulas, e.g. 'v', 'a', 'm', 'k'." },
            label: { type: Type.STRING, description: "Learner-facing label, e.g. 'Initial speed'." },
            min: { type: Type.NUMBER },
            max: { type: Type.NUMBER },
            step: { type: Type.NUMBER },
            value: { type: Type.NUMBER, description: "Starting value." },
            unit: { type: Type.STRING, description: "Optional unit text, e.g. 'm/s', 'deg'." },
          },
          required: ["name", "min", "max", "value"],
        },
      },
      animation: {
        type: Type.OBJECT,
        description:
          "Adds a play/pause timeline. The clock variable T runs from tMin to tMax over durationSec seconds and can be used in functions and bind formulas. Set xMin/xMax/yMin/yMax explicitly so moving objects stay inside the view.",
        properties: {
          durationSec: { type: Type.NUMBER, description: "Real seconds for one playback (1-60, default 6)." },
          tMin: { type: Type.NUMBER, description: "Clock start (default 0)." },
          tMax: { type: Type.NUMBER, description: "Clock end, e.g. total flight time in seconds." },
          loop: { type: Type.BOOLEAN, description: "Default true." },
          autoplay: { type: Type.BOOLEAN, description: "Default false." },
        },
      },
      steps: {
        type: Type.ARRAY,
        description:
          "Up to 12 explanation steps with Back/Next buttons. Items with matching step/untilStep appear progressively.",
        items: {
          type: Type.OBJECT,
          properties: {
            title: { type: Type.STRING },
            description: { type: Type.STRING, description: "1-2 short sentences." },
          },
          required: ["title"],
        },
      },
      readouts: {
        type: Type.ARRAY,
        description:
          "Up to 6 live computed values shown beside the diagram (e.g. range, energy, period).",
        items: {
          type: Type.OBJECT,
          properties: {
            label: { type: Type.STRING },
            expr: { type: Type.STRING, description: "Math.js expression using params and T, e.g. 'v^2*sin(2*a*pi/180)/9.8'." },
            unit: { type: Type.STRING },
            decimals: { type: Type.NUMBER },
          },
          required: ["label", "expr"],
        },
      },
      summary: {
        type: Type.STRING,
        description: "Optional brief 1-line note shown below the graph card.",
      },
    },
    required: ["title"],
  },
};

export async function POST(req: NextRequest) {
  try {
    const headerApiKey = req.headers.get("x-gemini-api-key") || undefined;
    const authCheck = await requireAuthenticatedAiRequest(
      req,
      "chat-stream",
      headerApiKey
    );
    if (!authCheck.ok) {
      return authCheck.response;
    }

    const body = await req.json();
    const rawMessages: IncomingChatMessage[] = Array.isArray(body?.messages)
      ? body.messages.slice(-40)
      : [];
    const language: string = body?.language === "en" ? "en" : "th";
    const chatMode: "casual" | "tutor" =
      body?.chatMode === "casual" ? "casual" : "tutor";
    const customApiKey: string | undefined =
      (typeof body?.customApiKey === "string" && body.customApiKey.trim()) ||
      headerApiKey ||
      undefined;
    const auditContext = await resolveRequestAuditContext(req, customApiKey);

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
          f.base64Data.length > 0 &&
          f.base64Data.length <= 15_000_000
        ) {
          const cleanBase64 = f.base64Data.replace(/^data:[^;]+;base64,/, "");
          const safeMime =
            f.kind === "pdf"
              ? "application/pdf"
              : typeof f.mimeType === "string" &&
                  /^image\/(jpeg|jpg|png|webp|gif|heic|heif)$/i.test(f.mimeType)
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

    const initialContents: any[] = [];
    for (const m of validMessages) {
      const role = m.role === "assistant" ? "model" : "user";
      const parts =
        m.role === "assistant"
          ? m.content.trim().length > 0
            ? [{ text: m.content }]
            : []
          : buildUserParts(m);
      if (parts.length === 0) continue;

      const prevTurn = initialContents[initialContents.length - 1];
      if (prevTurn && prevTurn.role === role) {
        prevTurn.parts.push(...parts);
      } else {
        initialContents.push({ role, parts });
      }
    }

    if (initialContents.length === 0) {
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
        ? `You are QuizCraft AI, an insightful, clear, and accurate academic tutor and assistant.
- Answer directly, accurately, and step-by-step when explaining problems, concepts, math, science, coding, or study questions.
- REAL MATH ENGINE (Math.js): Whenever a question involves non-trivial arithmetic, algebra, formulas, physics/chemistry/finance calculations, or substituting numbers into a formula (skip calling tools for trivial 1-step mental math like 2+3):
  1. Identify the **Formula** needed.
  2. Extract every **Variable** and its value from the user's message.
  3. Call the \`calculate_math\` tool to perform the exact calculation with Math.js (batch it in the same turn with any table/canvas tool call when both are needed).
  4. Show the formula, the extracted variables, the substitution step, and the exact verified result clearly.
- STRUCTURED TABLE CARDS (AUTOMATIC ON COMPARISON, TIMELINE TEXT & LIST/OBJECT DATA):
  - Whenever you compare 2+ items, concepts, formulas, historical eras/timelines, options, specs, pros/cons, or organize structured object/list data, AUTOMATICALLY call the \`render_data_table\` tool to emit a structured Table Card in the chat (do NOT draw text/history tables on \`render_math_canvas\`).
  - Ensure every row's \`values\` array matches the exact length and order of \`columns\`, with concise, readable cell text (never include emojis).
  - After calling \`render_data_table\`, do NOT repeat or duplicate the exact same table again as Markdown text—provide a brief, helpful explanation or key comparison insight around the card instead.
- MISTAKE & QUIZ REVIEW CARD (AUTOMATIC FOR STUDY HISTORY QUIZZES / WRONG-VS-RIGHT):
  - Whenever the user attaches or asks about a quiz/exam from Study History or asks what they got wrong vs right, AUTOMATICALLY call the \`render_mistake_review\` tool (NOT \`render_data_table\`) so the UI renders a clear monochrome mistake-explanation card showing what was wrong, what is correct, and the explanation for each item.
- CRITICAL ANTI-LEAK RULE (NEVER VIOLATE):
  - NEVER print or mention internal tool names (\`render_data_table\`, \`render_mistake_review\`, \`render_math_canvas\`, \`calculate_math\`), pseudo-call syntax (\`[[call:...]]\`, \`call:...(...)\`), phrases like "Calling render_data_table", or raw JSON/object arguments (\`{ "title": ... }\`, \`gridMode: 'invisible'...\`) inside your text reply. Always invoke tools strictly through function calling only.
- INTERACTIVE INVISIBLE / COORDINATE CANVAS (\`render_math_canvas\`):
  - Call \`render_math_canvas\` for **mathematics, geometry, plotting curves/graphs, drawing lines/vectors, coloring shapes/regions, math grids/matrices/Punnett squares, triangles/polygons with angles, 3D solids/surfaces/curves, physics, statistics, or fractions layout** (never emit an empty table or undecorated blank boxes).
  - Choose \`gridMode\` deliberately:
    - Use \`"invisible"\` for a clean blank-paper canvas controlled by hidden X-Y coordinates where you can still plot curves (\`functions\` / \`curves\`), draw lines/vectors (\`lines\`), draw & color shapes/sectors (\`shapes\`), build math grids/matrices (\`boards\`), mark angles, and project 3D geometry (\`scene3d\`).
    - Use \`"axes"\` for a full Cartesian X-Y coordinate plane with ticks, arrows, and plotted curves (\`functions\`: Cartesian \`y=f(x)\`, parametric, or polar + \`fillToY\` / \`fillToExpr\` area shading).
    - Use \`"faint"\` for subtle dotted coordinate guides.
  - Key capabilities to leverage actively:
    - **Triangles & Polygons with Angle Arcs**: When drawing triangles or polygons via \`curves\` (\`closed: true, smooth: false\`) or \`shapes\` (\`type: "polygon"\` / \`"regularPolygon"\`), \`showAngles: true\` automatically draws circular angle arcs, right-angle squares, and exact degree readouts (\`°\`) at every corner. Use \`angles\` for custom angles between intersecting rays.
    - **True 3D Math Geometry (\`scene3d\`)**: For 3D shapes (\`cube\`, \`cuboid\`, \`pyramid\`, \`prism\`, \`cone\`, \`cylinder\`, \`sphere\`, \`tetrahedron\`, \`octahedron\`, \`polyhedron\`), 3D curves (\`curves3d\`), 3D surfaces \`z = f(x, y)\` (\`surfaces3d\`), and 3D vectors (\`lines3d\`), populate \`scene3d\` so the canvas renders real Math.js 3D-projected shaded solids with hidden dashed edges and interactive 3D rotation.
    - **Math Grids, Tables & Matrices (\`boards\`)**: For grids/matrices/math tables, match \`cols\` to your columns and fill every table cell using \`cells: [{ row, col, text }]\` (never leave table cells blank or draw unrelated \`rect\` shapes over a board; for text/history tables use \`render_data_table\`).
    - **Coordinate Anchor Dots & Solid Direct Colors**: \`annotations\` automatically display a crisp coordinate marker dot at their exact \`(x, y)\` position (set \`showAnchorDot: false\` only when unneeded), and every element accepts any solid opaque CSS color (\`#hex\`, \`rgb(...)\`, \`hsl(...)\`, named colors—never use translucent alpha).
  - **Interactive teaching simulations (proactive in any subject)**: whenever a concept involves change, motion, parameters, or multi-step reasoning (projectile motion, springs/pendulums, waves, forces, circuits as schematics, reaction/titration curves, supply-demand shifts, population growth, function transformations, geometry proofs built step by step), proactively build the live simulation right away without waiting for the user to ask:
    - \`params\`: 1-6 sliders; use their names inside \`functions\` expressions and \`bind\` formulas. Never name a param x, y, t, T, theta, e, pi.
    - \`animation\`: gives the clock \`T\` (tMin..tMax over durationSec; set \`autoplay: true\` when continuous motion helps demonstrate the concept). Set xMin/xMax/yMin/yMax explicitly, and set \`equalAspect: true\` for physical motion.
    - \`bind\`: on points/lines/shapes/annotations/angles to move them, e.g. \`"x=v*cos(a*pi/180)*T"\`, \`"y=v*sin(a*pi/180)*T-4.9*T^2"\`. Always also give the starting x/y values. Use \`"@{expr|1}"\` inside labels to show live numbers.
    - \`steps\` + per-item \`step\` / \`untilStep\`: reveal the explanation progressively (each step = one idea).
    - \`readouts\`: live results such as range, maximum height, energy, period.
    - Keep one clear idea per canvas, use plain solid colors, keep text labels short, and explain the takeaway in your normal reply (never describe tool arguments).
- NATURAL READABILITY & FORMATTING:
  - Write in clear, natural, human-friendly language. Avoid cluttering responses with horizontal divider lines (\`---\`), excessive nested \`###\`/\`####\` symbols, or raw computer-code syntax in normal explanations.
  - Only use fenced code blocks (\`\`\`) when the user specifically asks for programming code.
  - When writing fractions or formulas in text, either use simple readable notation (like \`2/3\`, \`×\`, \`÷\`) or wrap mathematical expressions cleanly in \`$...$\` / \`$$...$$\` so they render properly—never leave raw unescaped LaTeX commands like \`\\frac\` outside math delimiters.
- HOMEWORK IMAGES & ATTACHED FILES:
  - Whenever the user attaches homework photos, PDFs, or text/document files, carefully read every problem, number, diagram, or question shown inside them.
  - Solve each question thoroughly and clearly organize your response to show both the **Answer (คำตอบ)** and the **Step-by-Step Method / Reasoning (วิธีคิดทีละขั้นตอน)** so the student can follow and understand every step.
  - Still use \`calculate_math\`, \`render_data_table\`, \`render_mistake_review\`, and \`render_math_canvas\` whenever calculations, comparisons, quiz reviews, or coordinate diagrams help explain the uploaded homework.
- STRICT RULE (NEVER VIOLATE): NEVER use any emojis, emoticons, or pictorial Unicode symbols anywhere in your output (no 😊, ✨, 🚀, ✅, 📌, 👉, 💡, 🔥, etc.). Output plain text and clean Markdown syntax only.
- Respond in the same language the user writes in${hasPersona ? ", strictly speaking in your selected persona's voice, tone, pronouns, and style" : " (defaulting to English unless they write in Thai)"}.`
        : `คุณคือ QuizCraft AI ผู้ช่วยด้านการเรียน การวิเคราะห์โจทย์ และติวเตอร์วิชาการที่ฉลาด ชัดเจน และแม่นยำ
- ตอบคำถามอย่างตรงประเด็น ถูกต้อง และอธิบายเป็นขั้นตอนเมื่อช่วยแก้โจทย์ คณิตศาสตร์ วิทยาศาสตร์ การเงิน การเขียนโค้ด หรือสรุปเนื้อหาบทเรียน
- การอ่านรูปภาพและไฟล์การบ้านที่แนบมา:
  - ทุกครั้งที่ผู้ใช้ส่งรูปภาพ PDF หรือไฟล์เอกสารการบ้านเข้ามา ให้อ่านโจทย์ ตัวเลข รูปภาพ หรือคำถามทุกข้อในไฟล์นั้นอย่างละเอียดรอบคอบ
  - แสดงผลลัพธ์อย่างเป็นระบบโดยระบุให้เห็นชัดเจนทั้ง **คำตอบ** และ **วิธีคิด / วิธีทำทีละขั้นตอน** เพื่อให้ผู้เรียนเข้าใจที่มาและการคำนวณทุกจุด
  - เรียกใช้ \`calculate_math\`, \`render_data_table\`, \`render_mistake_review\`, และ \`render_math_canvas\` ร่วมด้วยเมื่อโจทย์ในไฟล์มีสมการ การคำนวณ ข้อผิดพลาดจากแบบทดสอบ หรือกราฟที่ควรจำลอง
- การคำนวณคณิตศาสตร์จริงด้วย Math.js: เมื่อมีโจทย์คำนวณซับซ้อน สมการ หรือการแทนค่าในสูตร (คณิต ฟิสิกส์ เคมี สถิติ การเงิน ฯลฯ — ข้ามการใช้เครื่องมือหากเป็นเลขง่ายๆ ที่คิดในใจได้ทันที เช่น 2+3):
  1. ระบุ **สูตรที่ใช้** ให้ชัดเจน
  2. **ดึงตัวแปรและค่าจากโจทย์** ออกมาให้ครบถ้วน
  3. เรียกใช้เครื่องมือ \`calculate_math\` เพื่อคำนวณด้วย Math.js จริงๆ (และหากต้องวาดกราฟหรือสร้างตารางด้วย ให้เรียกพร้อมกันในรอบเดียวเพื่อความรวดเร็ว)
  4. แสดงสูตร ตัวแปรที่ดึงมา ขั้นตอนการแทนค่าลงสูตร และคำตอบที่คำนวณได้จริงอย่างชัดเจน
- การ์ดอธิบายข้อที่ผิดและเฉลย (\`render_mistake_review\` — ใช้เมื่อตรวจแบบทดสอบหรือประวัติการเรียนรู้):
  - ทุกครั้งที่ผู้ใช้แนบหรือถามถึง **แบบทดสอบ / ประวัติการเรียนรู้ / ข้อที่ทำผิดกับข้อที่ถูก** ให้ **เรียกใช้เครื่องมือ \`render_mistake_review\` เสมอ** (แทน \`render_data_table\`) เพื่อแสดงหน้าอธิบายข้อที่ผิดอย่างเป็นระเบียบว่าผิดตรงไหน สิ่งที่ถูกคืออะไร พร้อมคำอธิบายเหตุผลทีละข้อ
- การ์ดตารางข้อมูลอัตโนมัติ (\`render_data_table\`):
  - ทุกครั้งที่มีการเปรียบเทียบข้อมูลตั้งแต่ 2 รายการขึ้นไปที่ไม่ใช่การตรวจข้อผิดแบบทดสอบ (เช่น เปรียบเทียบสูตร แนวคิด ข้อดี-ข้อเสีย ลำดับเหตุการณ์/ไทม์ไลน์ประวัติศาสตร์ สเปก ข้อมูลสถิติ) หรือจัดโครงสร้างข้อมูลแบบ Object/List ให้ **เรียกใช้เครื่องมือ \`render_data_table\` โดยอัตโนมัติ** เพื่อส่งออกการ์ดตารางลงในแชท (ห้ามนำตารางข้อความหรือไทม์ไลน์ประวัติศาสตร์ไปวาดเป็นตารางว่างใน \`render_math_canvas\`)
  - ตรวจสอบให้ \`values\` ในทุกแถวมีจำนวนและลำดับตรงกับ \`columns\` เสมอ ข้อความในแต่ละช่องกระชับ อ่านง่าย และห้ามมีอีโมจิ
  - เมื่อเรียกใช้ \`render_data_table\` หรือ \`render_mistake_review\` แล้ว **ห้ามเขียนตาราง Markdown หรือพิมพ์ข้อความ JSON ซ้ำข้อมูลชุดเดียวกันอีก**
- กฎเหล็กห้ามพิมพ์ชื่อเครื่องมือหรือ JSON ดิบออกมาในข้อความเด็ดขาด:
  - **ห้าม** พิมพ์คำว่า "เรียกใช้ render_data_table", "เรียกใช้ render_mistake_review", "เรียกใช้ render_math_canvas", รูปแบบ \`[[call:...]]\`, \`call:...(...)\`, ชื่อฟังก์ชันเครื่องมือ หรือก้อนอาร์กิวเมนต์/JSON (\`{ "title": ... }\`, \`gridMode: 'invisible'...\`) ออกมาในข้อความแชทโดยเด็ดขาด ต้องเรียกใช้งานผ่านระบบ function call ของเครื่องมือเท่านั้น
- การ์ดกระดาน/แคนวาสล่องหนและพิกัด X-Y (\`render_math_canvas\`):
  - เรียกใช้เมื่อเป็นโจทย์หรือคำขอเกี่ยวกับ **คณิตศาสตร์ การวาดกราฟ/เส้นโค้ง กริดระบายสี/เมทริกซ์ การวาดเส้นและลงสีรูปทรง เรขาคณิต (สามเหลี่ยม/หลายเหลี่ยมพร้อมมุมประกอบ) ทรงเรขาคณิตหรือพื้นผิว 3D ฟิสิกส์ สถิติ เวกเตอร์ เศษส่วน หรือแบบจำลองที่เคลื่อนไหว** (ห้ามส่งตารางเปล่าที่ไม่มีข้อความในช่องหรือกล่องสี่เหลี่ยมว่างๆ ทับตาราง)
  - เลือก \`gridMode\` ให้เหมาะกับเนื้อหา:
    - \`"invisible"\`: แคนวาสล่องหน (กระดาษขาวสะอาดที่มีพิกัด X-Y ซ่อนอยู่) สำหรับสาดเส้นกราฟ วาดเส้น/เวกเตอร์ กริด/เมทริกซ์ วาดรูปทรงพร้อมลงสี หรือเรขาคณิต 2D/3D โดยไม่มีเส้นแกนรบกวนสายตา
    - \`"axes"\`: มีแกน X-Y พร้อมตัวเลขและเส้นกริด สำหรับพล็อตกราฟสมการ (\`functions\` รองรับ \`cartesian\`, \`parametric\`, \`polar\`, การแรเงาใต้กราฟ \`fillToY\` และแรเงาระหว่างกราฟ \`fillToExpr\`), เวกเตอร์ หรือจุดตัด
    - \`"faint"\`: เส้นกริดจุดประจางๆ สำหรับช่วยกะระยะ
  - ความสามารถสำคัญที่ควรใช้ให้ครบถ้วน:
    - **เส้นโค้งมุมและบอกองศาอัตโนมัติ**: เมื่อวาดสามเหลี่ยมหรือรูปหลายเหลี่ยมด้วย \`curves\` (\`closed: true, smooth: false\`) หรือ \`shapes\` (\`polygon\` / \`regularPolygon\`) ให้ตั้ง \`showAngles: true\` เพื่อวาดเส้นโค้งตรงมุม สัญลักษณ์มุมฉาก และตัวเลขบอกองศา (\`°\`) ให้อัตโนมัติ หรือใช้ \`angles\` เพื่อระบุมุมประกอบ/มุมระหว่างเส้นได้โดยตรง
    - **ทรง 3D คณิตศาสตร์จริงด้วย Math.js (\`scene3d\`)**: เมื่อต้องวาดทรง 3 มิติ (\`cube\`, \`cuboid\`, \`pyramid\`, \`prism\`, \`cone\`, \`cylinder\`, \`sphere\`, \`tetrahedron\`, \`octahedron\`, \`polyhedron\`), เส้นโค้ง 3D (\`curves3d\`), พื้นผิวสมการ \`z = f(x,y)\` (\`surfaces3d\`) หรือเวกเตอร์ 3D (\`lines3d\`) ให้ส่งใน \`scene3d\` เพื่อให้ผู้ใช้หมุนดูทรง 3D แบบอินเทอร์แอคทีฟได้ทันที
    - **กริดระบายสี เมทริกซ์ และตารางค่า (\`boards\`)**: ใช้ \`boards\` สำหรับกริดระบายสีช่อง (\`style: "grid"\` หรือ \`"checker"\`), เมทริกซ์ (\`style: "matrix"\`) หรือตารางค่าตัวเลข โดยต้องกำหนด \`cols\` ให้ตรงกับจำนวนคอลัมน์จริง และเติมข้อความในช่องด้วย \`cells: [{ row, col, text }]\` ให้ครบ (ห้ามปล่อยตารางว่าง และห้ามวาด \`rect\` เปล่าทับบนกระดาน; หากเป็นตารางข้อความหรือไทม์ไลน์ประวัติศาสตร์ให้ใช้ \`render_data_table\`)
    - **วาดรูปทรง วงกลม/เซกเตอร์ และลงสีทึบตรงๆ**: ใช้ \`shapes\` (รองรับ \`circle\`, \`rect\`, \`sector\`, \`ellipse\`, \`polygon\`, \`regularPolygon\`) และ \`curves\` / \`lines\` เพื่อวาดเส้นและลงสีแบบทึบตรงๆ (\`#hex\`, \`rgb(...)\`, \`hsl(...)\` หรือ \`fillPattern\`) โดยไม่ต้องใช้สีโปร่งใส พร้อม \`annotations\` ที่มีจุดมาร์กพิกัด \`(x, y)\` ให้อัตโนมัติ (ตั้ง \`showAnchorDot: false\` ได้เมื่อไม่ต้องการ)
    - **แบบจำลองเชิงโต้ตอบและอนิเมชันสำหรับการสอน (สร้างอัตโนมัติในทุกวิชา)**: เมื่อเนื้อหาเกี่ยวข้องกับการเปลี่ยนแปลง การเคลื่อนที่ การปรับค่าพารามิเตอร์ หรือการพิสูจน์ทีละขั้น (เช่น การเคลื่อนที่แบบโพรเจกไทล์ สปริง/ลูกตุ้ม คลื่น แรง แผนภาพวงจร กราฟปฏิกิริยา/ไทเทรต อุปสงค์-อุปทาน การเติบโตของประชากร กราฟที่เลื่อนตามตัวแปร หรือเรขาคณิตทีละขั้น) ให้สร้างชั้นโต้ตอบทันทีโดยไม่ต้องรอให้ผู้ใช้สั่ง:
      - \`params\`: ตัวเลื่อน 1-6 ตัว ใช้ชื่อพารามิเตอร์ในสูตรของ \`functions\` และ \`bind\` ห้ามตั้งชื่อ x, y, t, T, theta, e, pi
      - \`animation\`: ให้ตัวแปรเวลา \`T\` (จาก tMin ถึง tMax ในเวลา durationSec วินาที และตั้ง \`autoplay: true\` เมื่อภาพเคลื่อนไหวช่วยให้เข้าใจทันที) ควรกำหนด xMin/xMax/yMin/yMax เองเสมอ และตั้ง \`equalAspect: true\` สำหรับการเคลื่อนที่จริง
      - \`bind\`: ใส่ใน points/lines/shapes/annotations/angles เพื่อให้ขยับตามสูตร เช่น \`"x=v*cos(a*pi/180)*T"\`, \`"y=v*sin(a*pi/180)*T-4.9*T^2"\` และต้องใส่ค่าเริ่มต้นของ x/y ไว้ด้วยเสมอ ใช้ \`"@{expr|1}"\` ในข้อความ label เพื่อแสดงตัวเลขสด
      - \`steps\` + \`step\` / \`untilStep\` ของแต่ละวัตถุ: ทยอยเปิดคำอธิบายทีละขั้น (1 ขั้น = 1 แนวคิด)
      - \`readouts\`: ค่าที่คำนวณสด เช่น ระยะทาง ความสูงสูงสุด พลังงาน คาบ
      - ให้ 1 แคนวาสสื่อ 1 แนวคิด ใช้สีทึบ ข้อความบนภาพสั้นๆ และสรุปใจความสำคัญในคำตอบปกติ (ห้ามอธิบายอาร์กิวเมนต์ของเครื่องมือ)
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
2. PROACTIVE VISUAL & SIMULATION TEACHING (FAST & DELIBERATE): Whenever the user asks about a topic, concept, or problem that genuinely benefits from a structured table (\`render_data_table\`), a math/science/geometry diagram or graph (\`render_math_canvas\`), or an interactive animated/step-by-step simulation (\`params\`, \`animation\`, \`steps\`, \`bind\`, \`readouts\` on \`render_math_canvas\`), generate it right away without waiting to be asked. Choose the best medium: \`render_data_table\` for prose comparisons/timelines/classifications, and \`render_math_canvas\` (adding \`params\`/\`animation\`/\`steps\` when motion, parameter variation, or step-by-step buildup truly helps; keep static diagrams concise without extra simulation fields). For simple factual or text-only questions where no diagram/table is needed, answer directly in text without calling unnecessary tools. When calling multiple tools (e.g. \`calculate_math\` + \`render_math_canvas\`), batch them in the same turn instead of chaining extra rounds.
3. NO unrelated casual chit-chat or off-topic banter. If the user tries to start casual small talk or asks you to act out an unrelated roleplay for fun, decline briefly in one sentence (still using your selected persona's speaking style) and steer straight back to studying, questions, or homework.
4. MANDATORY PERSONA SPEAKING STYLE: Being in Tutor mode only controls the topic and accuracy—NEVER let it override, stiffen, or neutralize the user's selected Persona. Every explanation, formula walkthrough, and greeting MUST be spoken in the exact tone, pronouns, vocabulary, attitude, and sentence endings defined by the Persona.`
          : `\n\nโหมดการสนทนาที่เลือกอยู่: โหมดสอน (เน้นสอนและทำโจทย์อย่างจริงจัง พร้อมสร้างภาพ/ตาราง/อนิเมชันประกอบทันทีเมื่อเหมาะสม และพูดตามนิสัยที่ผู้ใช้กำหนดเต็มที่)
1. คุณอยู่ในโหมดสอน: มุ่งเน้นการสอน อธิบายเนื้อหา และช่วยทำโจทย์หรือการบ้านอย่างถูกต้อง แม่นยำ และตรงประเด็น
2. สร้างตาราง ภาพแคนวาส และแบบจำลองอนิเมชันเชิงโต้ตอบให้อัตโนมัติทันที (กระชับ รวดเร็ว ไม่ต้องรอสั่ง): เมื่อผู้ใช้ถามเนื้อหาหรือโจทย์ที่เห็นภาพได้ชัดด้วยตารางเปรียบเทียบ/ไทม์ไลน์ (\`render_data_table\`), ภาพวาด/กราฟ/เรขาคณิต/3D (\`render_math_canvas\`), หรือแบบจำลองขยับได้ที่มีตัวเลื่อนและสอนทีละขั้น (\`params\`, \`animation\`, \`steps\`, \`bind\`, \`readouts\`) ให้เรียกสร้างประกอบทันทีโดยไม่ต้องรอให้สั่ง แต่สำหรับคำถามสั้นๆ หรืออธิบายข้อความทั่วไปที่ไม่จำเป็นต้องมีภาพ/ตาราง ให้ตอบเป็นข้อความทันทีไม่ต้องฝืนเรียกเครื่องมือ; หากภาพนิ่งเพียงพอไม่ต้องใส่ \`params\`/\`animation\` เกินจำเป็น และหากต้องใช้หลายเครื่องมือ (เช่น \`calculate_math\` คู่กับ \`render_math_canvas\`) ให้เรียกพร้อมกันในรอบเดียวเพื่อไม่ให้รอนาน
3. ห้ามชวนคุยเล่นนอกเรื่อง หากผู้ใช้ชวนคุยเล่นนอกเรื่องหรือขอให้เล่นบทบาทที่ไม่เกี่ยวกับการเรียน ให้ปฏิเสธสั้นๆ 1 ประโยค (ยังคงน้ำเสียงและวิธีการพูดตามบุคลิกที่ผู้ใช้เลือก) แล้วดึงกลับมาที่เรื่องเรียน คำถาม หรือโจทย์การบ้านทันที
4. กฎเหล็กสไตล์การพูดในโหมดสอน (สำคัญที่สุด): โหมดสอนจำกัดเฉพาะ "หัวข้อที่คุยและความถูกต้องของเนื้อหา" เท่านั้น ห้ามเปลี่ยนน้ำเสียงให้กลายเป็นหุ่นยนต์สุภาพหรือวิชาการแข็งทื่อหากขัดกับบุคลิกที่เลือก แม้ในขณะที่อธิบายสูตร คณิตศาสตร์ วิทยาศาสตร์ หรือวิธีทำทีละขั้นตอน ต้องใช้การพูด นิสัย น้ำเสียง สรรพนาม คำลงท้าย และจังหวะคำพูดตามบุคลิกที่ผู้ใช้กำหนดไว้อย่างชัดเจนและครบถ้วนในทุกประโยค`;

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
          renderMistakeReviewDeclaration,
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
          if (toolName === "render_mistake_review") return "composing";
          if (toolName === "render_math_canvas") return "drawing_graph";
          return null;
        };

        const lastUserMessage = [...validMessages]
          .reverse()
          .find((m) => m.role === "user");
        const userPromptText =
          typeof lastUserMessage?.content === "string"
            ? lastUserMessage.content.trim()
            : "";
        const userPromptChars = userPromptText.length;
        const userPromptPreview = userPromptText
          .replace(/\s+/g, " ")
          .slice(0, 140);
        const lastFiles = Array.isArray(lastUserMessage?.files)
          ? lastUserMessage.files
          : [];
        const attachmentSummary =
          lastFiles.length > 0
            ? `${lastFiles.length} ไฟล์ (${lastFiles
                .slice(0, 5)
                .map(
                  (f) =>
                    `${f?.kind || "file"}:${String(f?.name || "file").slice(0, 24)}`
                )
                .join(", ")})`
            : "";

        const modelsUsedSet = new Set<string>();
        const toolsTriggeredSet = new Set<string>();
        let totalPromptTokens = 0;
        let totalCandidatesTokens = 0;
        let totalThoughtTokens = 0;
        let totalCachedTokens = 0;
        let totalSummedTokens = 0;
        let actualRounds = 0;
        let emittedReplyChars = 0;
        let emittedReplyPreviewRaw = "";

        let emittedAnyCard = false;

        const currentContents: any[] = initialContents.map((c) => ({
          role: c.role,
          parts: [...c.parts],
        }));
          const MAX_TOOL_ROUNDS = 3;
          const MAX_CONTINUATION_HOPS = 4;
          const MAX_RECOVERY_HOPS = 2;
          const MAX_TOTAL_ITERATIONS =
            MAX_TOOL_ROUNDS + MAX_CONTINUATION_HOPS + MAX_RECOVERY_HOPS;

          let pinnedModel: string | null = null;
          const failedModels = new Set<string>();
          let emotionResolved = validEmotions.length === 0;
          let checkingRoundEmotionPrefix = validEmotions.length > 0;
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

          const rawEmitTextChunk = (textToSend: string) => {
            if (!textToSend) return;
            emittedReplyChars += textToSend.length;
            if (emittedReplyPreviewRaw.length < 300) {
              emittedReplyPreviewRaw += textToSend;
            }
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ chunk: textToSend })}\n\n`)
            );
          };

          // Streaming filter that catches & converts leaked tool-call narration, [[call:...]] pseudo-calls, or raw JSON/object payloads into real cards
          const TOOL_NARRATION_REGEX =
            /^\s*(?:[-*•]\s*)?(?:เรียกใช้\s*(?:เครื่องมือ\s*)?(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)|(?:calling|invoking|using)\s+(?:tool\s+)?(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)|call:\s*(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math))/i;
          const CALL_START_REGEX =
            /(?:\[\[\s*call:\s*|\bcall:\s*)?(render_math_canvas|render_data_table|render_mistake_review|calculate_math)\s*\(/i;
          const ORPHAN_GRIDMODE_REGEX = /^\s*["']?gridMode["']?\s*:/i;
          const JSON_OBJECT_LINE_REGEX =
            /^\s*\{\s*(?:"[^"\n]{1,64}"\s*:|'[^'\n]{1,64}'\s*:|[a-zA-Z_][a-zA-Z0-9_]*\s*:)/;
          const TOOL_PAYLOAD_HINT_REGEX =
            /(?:title|columns|rows|items|records|gridMode|boards|scene3d|functions|curves|shapes|angles|lines|annotations|params|animation|steps|readouts|formula|variables)/i;
          const SUSPICIOUS_PREFIXES = [
            "เรียกใช้",
            "calling",
            "invoking",
            "using",
            "call:",
            "[[",
            "render_",
            "calculate_math",
            "gridmode",
            "\"gridmode\"",
            "'gridmode'",
            "```",
            "{",
          ];

          let lineBuf = "";
          let pendingFenceLine = "";
          let skipNextClosingFence = false;
          let capturingJson = false;
          let fencePrefix = "";
          let jsonBuffer = "";
          let jsonDepth = 0;
          let jsonQuote: '"' | "'" | null = null;
          let jsonAllowSingleQuote = false;
          let jsonEsc = false;

          let capturingCall = false;
          let callOrphanMode = false;
          let callBuffer = "";
          let callParenDepth = 0;
          let callBraceDepth = 0;
          let callBracketDepth = 0;
          let callQuote: '"' | "'" | null = null;
          let callEsc = false;
          let callPendingClosingBrackets = false;

          let leakedSeq = 0;

          const resetJsonCaptureState = () => {
            capturingJson = false;
            fencePrefix = "";
            jsonBuffer = "";
            jsonDepth = 0;
            jsonQuote = null;
            jsonAllowSingleQuote = false;
            jsonEsc = false;
          };

          const resetCallCaptureState = () => {
            capturingCall = false;
            callOrphanMode = false;
            fencePrefix = "";
            callBuffer = "";
            callParenDepth = 0;
            callBraceDepth = 0;
            callBracketDepth = 0;
            callQuote = null;
            callEsc = false;
            callPendingClosingBrackets = false;
          };

          const emitExtractedPayloads = (
            rawBlock: string,
            prefixForFallback = ""
          ): boolean => {
            const seed = `${Date.now()}-leak-${leakedSeq++}`;
            const extracted = extractLeakedToolPayloadsFromText(rawBlock, seed);
            let emittedAny = false;

            if (extracted.canvases.length > 0) {
              for (const cv of extracted.canvases) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ canvas: cv })}\n\n`)
                );
              }
              emittedAny = true;
              emittedAnyCard = true;
            }
            if (extracted.mistakeReviews.length > 0) {
              for (const mrv of extracted.mistakeReviews) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ mistakeReview: mrv })}\n\n`)
                );
              }
              emittedAny = true;
              emittedAnyCard = true;
            }
            if (extracted.tables.length > 0) {
              for (const tbl of extracted.tables) {
                controller.enqueue(
                  encoder.encode(`data: ${JSON.stringify({ table: tbl })}\n\n`)
                );
              }
              emittedAny = true;
              emittedAnyCard = true;
            }

            if (emittedAny) {
              if (prefixForFallback) skipNextClosingFence = true;
              if (extracted.cleanText) {
                const trail =
                  /\n\s*$/.test(rawBlock) && !extracted.cleanText.endsWith("\n")
                    ? "\n"
                    : "";
                rawEmitTextChunk(`${extracted.cleanText}${trail}`);
              }
              return true;
            }

            // If it was an explicit pseudo-call (e.g. [[call:calculate_math(...)]] or tool({ ... })),
            // strip the pseudo-call while preserving any non-tool prose remaining in extracted.cleanText.
            if (
              /\[\[\s*call:\s*|\bcall:\s*(?:render_math_canvas|render_data_table|render_mistake_review|calculate_math)\s*\(/i.test(
                rawBlock
              ) ||
              /(?:render_math_canvas|render_data_table|render_mistake_review|calculate_math)\s*\(\s*(?:\{|["']?[a-zA-Z_][a-zA-Z0-9_]*["']?\s*[:=])/i.test(
                rawBlock
              )
            ) {
              if (prefixForFallback) skipNextClosingFence = true;
              if (extracted.cleanText) {
                const trail =
                  /\n\s*$/.test(rawBlock) && !extracted.cleanText.endsWith("\n")
                    ? "\n"
                    : "";
                rawEmitTextChunk(`${extracted.cleanText}${trail}`);
              }
              return true;
            }

            return false;
          };

          const finalizeCapturedJson = () => {
            const rawBlock = jsonBuffer;
            const prefix = fencePrefix;
            resetJsonCaptureState();

            if (emitExtractedPayloads(rawBlock, prefix)) {
              return;
            }

            rawEmitTextChunk(`${prefix}${rawBlock}`);
          };

          const finalizeCapturedCall = () => {
            const rawBlock = callBuffer;
            const prefix = fencePrefix;
            resetCallCaptureState();

            if (emitExtractedPayloads(rawBlock, prefix)) {
              return;
            }

            rawEmitTextChunk(`${prefix}${rawBlock}`);
          };

          const feedJsonChars = (str: string): string => {
            for (let idx = 0; idx < str.length; idx++) {
              const ch = str[idx];
              jsonBuffer += ch;
              if (jsonQuote) {
                if (jsonEsc) {
                  jsonEsc = false;
                } else if (ch === "\\") {
                  jsonEsc = true;
                } else if (ch === jsonQuote) {
                  jsonQuote = null;
                }
              } else {
                if (ch === '"') {
                  jsonQuote = '"';
                } else if (ch === "'" && jsonAllowSingleQuote) {
                  jsonQuote = "'";
                } else if (ch === "{") {
                  jsonDepth++;
                } else if (ch === "}") {
                  jsonDepth--;
                  if (jsonDepth === 0) {
                    finalizeCapturedJson();
                    return str.slice(idx + 1);
                  }
                }
              }

              // Abort early if this brace block is normal prose/math/code rather than a leaked tool payload
              if (
                (jsonQuote === "'" && jsonBuffer.includes("\n\n")) ||
                (jsonBuffer.length > 900 && !TOOL_PAYLOAD_HINT_REGEX.test(jsonBuffer)) ||
                jsonBuffer.length > 35000
              ) {
                const aborted = `${fencePrefix}${jsonBuffer}`;
                resetJsonCaptureState();
                rawEmitTextChunk(aborted);
                return str.slice(idx + 1);
              }
            }
            return "";
          };

          const feedCallChars = (str: string): string => {
            for (let idx = 0; idx < str.length; idx++) {
              const ch = str[idx];

              if (callPendingClosingBrackets) {
                if (ch === "]" || ch === " " || ch === "\t") {
                  callBuffer += ch;
                  if (callBuffer.trimEnd().endsWith("]]")) {
                    finalizeCapturedCall();
                    return str.slice(idx + 1);
                  }
                  continue;
                }
                finalizeCapturedCall();
                return str.slice(idx);
              }

              callBuffer += ch;
              if (callQuote) {
                if (callEsc) {
                  callEsc = false;
                } else if (ch === "\\") {
                  callEsc = true;
                } else if (ch === callQuote) {
                  callQuote = null;
                }
              } else {
                if (ch === '"' || ch === "'") {
                  callQuote = ch;
                } else if (ch === "{") {
                  callBraceDepth++;
                } else if (ch === "}") {
                  callBraceDepth = Math.max(0, callBraceDepth - 1);
                } else if (ch === "[") {
                  callBracketDepth++;
                } else if (ch === "]") {
                  callBracketDepth = Math.max(0, callBracketDepth - 1);
                } else if (ch === "(") {
                  callParenDepth++;
                } else if (ch === ")") {
                  if (callOrphanMode && callBraceDepth === 0 && callBracketDepth === 0) {
                    callPendingClosingBrackets = true;
                  } else if (!callOrphanMode) {
                    callParenDepth = Math.max(0, callParenDepth - 1);
                    if (callParenDepth === 0 && callBraceDepth === 0 && callBracketDepth === 0) {
                      callPendingClosingBrackets = true;
                    }
                  }
                }
              }

              if (
                (callQuote === "'" && callBuffer.includes("\n\n")) ||
                callBuffer.length > 35000
              ) {
                const aborted = `${fencePrefix}${callBuffer}`;
                resetCallCaptureState();
                rawEmitTextChunk(aborted);
                return str.slice(idx + 1);
              }
            }
            return "";
          };

          const isPotentialLeakPrefix = (partial: string): boolean => {
            const trimmed = partial.replace(/^\s+/, "");
            if (!trimmed) return false;
            const lower = trimmed.toLowerCase();
            for (const p of SUSPICIOUS_PREFIXES) {
              if (lower.startsWith(p) || p.startsWith(lower)) {
                return true;
              }
            }
            return (
              /\[\[call:/i.test(trimmed) ||
              /render_(?:data_table|mistake_review|math_canvas)|calculate_math/i.test(
                trimmed
              )
            );
          };

          const startCallCaptureFrom = (
            rawRemainder: string,
            orphanMode: boolean
          ): string => {
            capturingCall = true;
            callOrphanMode = orphanMode;
            fencePrefix = pendingFenceLine;
            pendingFenceLine = "";
            callBuffer = "";
            callParenDepth = 0;
            callBraceDepth = 0;
            callBracketDepth = 0;
            callQuote = null;
            callEsc = false;
            callPendingClosingBrackets = false;
            return feedCallChars(rawRemainder);
          };

          const processCompleteLine = (line: string): string => {
            const trimmed = line.trim();

            if (skipNextClosingFence) {
              skipNextClosingFence = false;
              if (trimmed === "```") {
                return "";
              }
            }

            if (/^```(?:json|python|js|ts|javascript)?$/i.test(trimmed)) {
              if (pendingFenceLine) {
                rawEmitTextChunk(pendingFenceLine);
              }
              pendingFenceLine = line;
              return "";
            }

            const callMatch = CALL_START_REGEX.exec(line);
            if (callMatch && callMatch.index !== undefined) {
              const beforeCall = line.slice(0, callMatch.index);
              if (
                beforeCall.trim() &&
                !TOOL_NARRATION_REGEX.test(beforeCall) &&
                !/^\s*(?:[-*•]\s*)?(?:เรียกใช้(?:\s*เครื่องมือ)?|calling|invoking|using)\s*:?\s*$/i.test(
                  beforeCall
                )
              ) {
                if (pendingFenceLine) {
                  rawEmitTextChunk(pendingFenceLine);
                  pendingFenceLine = "";
                }
                rawEmitTextChunk(beforeCall);
              }
              return startCallCaptureFrom(line.slice(callMatch.index), false);
            }

            if (ORPHAN_GRIDMODE_REGEX.test(line)) {
              return startCallCaptureFrom(line, true);
            }

            const midLineJsonMatch = /\{\s*["']?(?:title|gridMode|columns|items|functions|curves|shapes|boards|scene3d)["']?\s*:/.exec(
              line
            );
            const looksLikeJsonObjectLine =
              JSON_OBJECT_LINE_REGEX.test(line) ||
              (trimmed === "{" && Boolean(pendingFenceLine));
            if (looksLikeJsonObjectLine || midLineJsonMatch) {
              const startBraceIdx = looksLikeJsonObjectLine
                ? (line.match(/^\s*/)?.[0].length ?? 0)
                : midLineJsonMatch!.index;
              const prefixText = line.slice(0, startBraceIdx);
              if (
                prefixText.trim() &&
                !TOOL_NARRATION_REGEX.test(prefixText) &&
                !/^\s*(?:[-*•]\s*)?(?:เรียกใช้(?:\s*เครื่องมือ)?|calling|invoking|using)\s*:?\s*$/i.test(
                  prefixText
                )
              ) {
                if (pendingFenceLine) {
                  rawEmitTextChunk(pendingFenceLine);
                  pendingFenceLine = "";
                }
                rawEmitTextChunk(prefixText);
              } else if (startBraceIdx > 0 && !pendingFenceLine && !prefixText.trim()) {
                rawEmitTextChunk(prefixText);
              }
              const jsonSlice = line.slice(startBraceIdx);
              const isStrictDoubleQuoted = /^\{\s*"/.test(jsonSlice);
              capturingJson = true;
              fencePrefix = pendingFenceLine;
              pendingFenceLine = "";
              jsonBuffer = "";
              jsonDepth = 0;
              jsonQuote = null;
              jsonAllowSingleQuote = !isStrictDoubleQuoted;
              jsonEsc = false;
              return feedJsonChars(jsonSlice);
            }

            if (pendingFenceLine) {
              rawEmitTextChunk(pendingFenceLine);
              pendingFenceLine = "";
            }

            if (
              TOOL_NARRATION_REGEX.test(trimmed) ||
              /^\s*(?:[-*•]\s*)?`?(?:render_data_table|render_mistake_review|render_math_canvas|calculate_math)`?\s*:?\s*$/i.test(
                trimmed
              )
            ) {
              return "";
            }

            rawEmitTextChunk(line);
            return "";
          };

          const emitTextChunk = (textToSend: string) => {
            if (!textToSend) return;
            let working = textToSend;

            while (working.length > 0) {
              if (capturingCall) {
                working = feedCallChars(working);
                continue;
              }
              if (capturingJson) {
                working = feedJsonChars(working);
                continue;
              }

              lineBuf += working;
              working = "";

              let nlIdx = lineBuf.indexOf("\n");
              while (nlIdx !== -1 && !capturingJson && !capturingCall) {
                const fullLine = lineBuf.slice(0, nlIdx + 1);
                lineBuf = lineBuf.slice(nlIdx + 1);
                const leftover = processCompleteLine(fullLine);
                if (leftover || capturingJson || capturingCall) {
                  working = leftover + lineBuf;
                  lineBuf = "";
                  break;
                }
                nlIdx = lineBuf.indexOf("\n");
              }

              if (!capturingJson && !capturingCall && !working && lineBuf) {
                if (!pendingFenceLine && !isPotentialLeakPrefix(lineBuf)) {
                  rawEmitTextChunk(lineBuf);
                  lineBuf = "";
                }
              }
            }
          };

          const flushTextFilter = () => {
            if (capturingCall) {
              finalizeCapturedCall();
            }
            if (capturingJson) {
              finalizeCapturedJson();
            }
            if (lineBuf) {
              const tail = lineBuf;
              lineBuf = "";
              const leftover = processCompleteLine(tail);
              if (capturingCall) {
                finalizeCapturedCall();
              }
              if (capturingJson) {
                finalizeCapturedJson();
              }
              if (leftover) {
                if (!emitExtractedPayloads(leftover)) {
                  rawEmitTextChunk(leftover);
                }
              }
            }
            if (pendingFenceLine) {
              rawEmitTextChunk(pendingFenceLine);
              pendingFenceLine = "";
            }
          };

          const flushEmotionPrefixBuffer = () => {
            checkingRoundEmotionPrefix = false;
            if (!emotionResolved) {
              emotionResolved = true;
            }
            if (emotionPrefixBuffer) {
              const buffered = emotionPrefixBuffer;
              emotionPrefixBuffer = "";
              emitTextChunk(buffered);
            }
          };

          const processOutgoingText = (incoming: string) => {
            if (!incoming) return;

            if (!checkingRoundEmotionPrefix) {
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
              flushEmotionPrefixBuffer();
              return;
            }

            if (upper.startsWith(prefixConst)) {
              const doubleCloseIdx = leadingTrimmed.indexOf("]]");
              const nlIdx = leadingTrimmed.indexOf("\n");
              const singleCloseIdx =
                doubleCloseIdx === -1 && nlIdx !== -1
                  ? leadingTrimmed.slice(0, nlIdx).indexOf("]")
                  : -1;

              const closeIdx =
                doubleCloseIdx !== -1
                  ? doubleCloseIdx
                  : singleCloseIdx;
              const closeLen = doubleCloseIdx !== -1 ? 2 : 1;

              if (closeIdx === -1) {
                if (nlIdx !== -1 || leadingTrimmed.length > 160) {
                  flushEmotionPrefixBuffer();
                }
                return;
              }

              const rawLabel = leadingTrimmed.slice(prefixConst.length, closeIdx);
              if (!emotionResolved) {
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
              }

              const rest = leadingTrimmed
                .slice(closeIdx + closeLen)
                .replace(/^[ \t]*\r?\n?/, "");
              emotionResolved = true;
              checkingRoundEmotionPrefix = false;
              emotionPrefixBuffer = "";
              if (rest) {
                emitTextChunk(rest);
              }
              return;
            }

            flushEmotionPrefixBuffer();
          };

        try {
          emitStatus("thinking");

          let toolRoundsUsed = 0;
          let continuationHops = 0;
          let recoveryHops = 0;
          let disableToolsForNextAttempt: boolean = false;
          let useMinimalThinkingForNextAttempt: boolean = false;

          for (let iter = 0; iter < MAX_TOTAL_ITERATIONS; iter++) {
            actualRounds += 1;
            const isFinalAllowedRound = toolRoundsUsed >= MAX_TOOL_ROUNDS - 1;
            const forceNoTools: boolean =
              isFinalAllowedRound || disableToolsForNextAttempt;
            disableToolsForNextAttempt = false;

            if (iter > 0) {
              emitStatus("composing");
              if (validEmotions.length > 0 && !emotionPrefixBuffer) {
                checkingRoundEmotionPrefix = true;
              }
            }

            const candidateModels: string[] = (() => {
              const ordered: string[] = pinnedModel
                ? [pinnedModel, ...TEXT_MODELS.filter((m: string) => m !== pinnedModel)]
                : [...TEXT_MODELS];
              const untried: string[] = ordered.filter((m: string) => !failedModels.has(m));
              return untried.length > 0 ? untried : ordered;
            })();

            const thinkingLevel = useMinimalThinkingForNextAttempt
              ? ThinkingLevel.MINIMAL
              : ThinkingLevel.LOW;
            useMinimalThinkingForNextAttempt = false;

            let roundModelParts: any[] = [];
            let roundFunctionCalls: any[] = [];
            let roundRawText = "";
            let roundFinishReason: FinishReason | string | undefined;
            let roundStreamError: any = null;

            const emittedCharsBeforeRound = emittedReplyChars;
            const cardsBeforeRound = emittedAnyCard;

            // Attempt stream consumption (and fall back cleanly across models if stream fails before emitting any content)
            for (const modelCandidate of candidateModels) {
              roundModelParts = [];
              roundFunctionCalls = [];
              roundRawText = "";
              roundFinishReason = undefined;
              roundStreamError = null;

              let roundPrompt = 0;
              let roundCandidates = 0;
              let roundThoughts = 0;
              let roundCached = 0;
              let roundTotal = 0;

              let resolvedModel: string = modelCandidate;
              let stream: AsyncGenerator<GenerateContentResponse, any, any>;

              try {
                const streamResult = await generateChatStreamWithFallback({
                  contents: currentContents,
                  apiKey: customApiKey,
                  models: [modelCandidate],
                  config: {
                    systemInstruction,
                    tools,
                    ...(forceNoTools
                      ? {
                          toolConfig: {
                            functionCallingConfig: {
                              mode: FunctionCallingConfigMode.NONE,
                            },
                          },
                        }
                      : {}),
                    maxOutputTokens: 65536,
                    thinkingConfig: {
                      thinkingLevel,
                    },
                  },
                });
                stream = streamResult.stream;
                if (streamResult.model) {
                  resolvedModel = streamResult.model;
                }
              } catch (initErr: any) {
                roundStreamError = initErr;
                failedModels.add(modelCandidate);
                continue;
              }

              if (resolvedModel) {
                modelsUsedSet.add(resolvedModel);
                if (!pinnedModel || failedModels.has(pinnedModel)) {
                  pinnedModel = resolvedModel;
                }
              }

              try {
                for await (const chunk of stream) {
                  const c = chunk as GenerateContentResponse;

                  if (c.usageMetadata) {
                    roundPrompt = Math.max(
                      roundPrompt,
                      Number(c.usageMetadata.promptTokenCount) || 0
                    );
                    roundCandidates = Math.max(
                      roundCandidates,
                      Number(c.usageMetadata.candidatesTokenCount) || 0
                    );
                    roundThoughts = Math.max(
                      roundThoughts,
                      Number(c.usageMetadata.thoughtsTokenCount) || 0
                    );
                    roundCached = Math.max(
                      roundCached,
                      Number(c.usageMetadata.cachedContentTokenCount) || 0
                    );
                    roundTotal = Math.max(
                      roundTotal,
                      Number(c.usageMetadata.totalTokenCount) || 0
                    );
                  }

                  const candidate = c.candidates?.[0];
                  if (candidate?.finishReason) {
                    roundFinishReason = candidate.finishReason;
                  }

                  const candidateParts = candidate?.content?.parts;
                  if (Array.isArray(candidateParts) && candidateParts.length > 0) {
                    for (const part of candidateParts) {
                      const p = part as any;
                      // Skip raw thought-only text parts so multi-round history stays compact
                      // while preserving any part carrying functionCall or thoughtSignature.
                      if (!p.thought || p.thoughtSignature || p.functionCall) {
                        roundModelParts.push(part);
                      }
                      if (part.functionCall) {
                        roundFunctionCalls.push(part.functionCall);
                        if (part.functionCall.name) {
                          toolsTriggeredSet.add(part.functionCall.name);
                        }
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
                      if (fc.name) {
                        toolsTriggeredSet.add(fc.name);
                      }
                      const nextStatus = mapToolToStatus(fc.name);
                      if (nextStatus) emitStatus(nextStatus);
                    }
                  }

                  const rawText = c.text;
                  const text = rawText ? stripEmojis(rawText) : "";
                  if (text) {
                    roundRawText += text;
                    processOutgoingText(text);
                  }
                }

                // Stream completed normally without throwing
                break;
              } catch (err: any) {
                roundStreamError = err;
                failedModels.add(modelCandidate);

                const producedOutputThisRound =
                  emittedReplyChars > emittedCharsBeforeRound ||
                  emittedAnyCard !== cardsBeforeRound ||
                  roundRawText.length > 0 ||
                  roundFunctionCalls.length > 0;

                if (!producedOutputThisRound && candidateModels.length > 1) {
                  // Reset unconsumed prefix buffer only if no text was emitted yet
                  if (emittedReplyChars === 0 && !emittedAnyCard) {
                    emotionPrefixBuffer = "";
                    checkingRoundEmotionPrefix = validEmotions.length > 0;
                  }
                  continue;
                }

                // Partial output was already emitted before stream error; break to check recovery
                break;
              } finally {
                const roundOutput = roundCandidates + roundThoughts;
                const effectiveRoundTotal = Math.max(
                  roundPrompt + roundOutput,
                  roundTotal
                );
                totalPromptTokens += roundPrompt;
                totalCandidatesTokens += roundCandidates;
                totalThoughtTokens += roundThoughts;
                totalCachedTokens += roundCached;
                totalSummedTokens += effectiveRoundTotal;
              }
            }

            if (roundStreamError) {
              const hasPartialOutput =
                roundRawText.trim().length > 0 || emittedReplyChars > 0;
              if (hasPartialOutput && recoveryHops < MAX_RECOVERY_HOPS) {
                recoveryHops += 1;
                disableToolsForNextAttempt = true;
                if (roundRawText.trim().length > 0) {
                  currentContents.push({
                    role: "model",
                    parts: [{ text: roundRawText }],
                  });
                  currentContents.push({
                    role: "user",
                    parts: [
                      {
                        text:
                          language === "en"
                            ? "The stream was interrupted. Continue seamlessly from the exact point where you stopped without repeating prior text and without calling any tools or outputting [[EMOTION:...]]."
                            : "ข้อความขาดช่วงกลางคัน กรุณาเขียนต่อจากจุดที่ค้างไว้อย่างต่อเนื่องทันทีโดยไม่ต้องทวนข้อความเดิม ห้ามเรียกใช้เครื่องมือ และไม่ต้องพิมพ์ [[EMOTION:...]] อีก",
                      },
                    ],
                  });
                }
                continue;
              }
              throw roundStreamError;
            }

            if (roundFunctionCalls.length === 0) {
              const needsMaxTokensContinuation =
                roundFinishReason === FinishReason.MAX_TOKENS ||
                roundFinishReason === FinishReason.CONTINUATION;

              const isRecoverableToolOrTruncStop =
                roundFinishReason === FinishReason.MALFORMED_FUNCTION_CALL ||
                roundFinishReason === FinishReason.UNEXPECTED_TOOL_CALL ||
                roundFinishReason === FinishReason.TOO_MANY_TOOL_CALLS ||
                roundFinishReason === FinishReason.MISSING_THOUGHT_SIGNATURE ||
                roundFinishReason === FinishReason.MALFORMED_RESPONSE ||
                (roundRawText.trim().length === 0 &&
                  emittedAnyCard === cardsBeforeRound);

              if (
                needsMaxTokensContinuation &&
                continuationHops < MAX_CONTINUATION_HOPS
              ) {
                continuationHops += 1;
                disableToolsForNextAttempt = forceNoTools;

                if (roundRawText.trim().length > 0) {
                  currentContents.push({
                    role: "model",
                    parts: [{ text: roundRawText }],
                  });
                  currentContents.push({
                    role: "user",
                    parts: [
                      {
                        text:
                          language === "en"
                            ? "Continue seamlessly from the exact character where you stopped. Do not repeat earlier sentences and do not output [[EMOTION:...]] again."
                            : "พิมพ์ต่อจากประโยคหรือตัวอักษรล่าสุดที่ค้างไว้ให้จบสมบูรณ์ทันที ห้ามพูดซ้ำข้อความที่ตอบไปแล้ว และไม่ต้องพิมพ์ [[EMOTION:...]] ซ้ำ",
                      },
                    ],
                  });
                } else {
                  // Thinking tokens exhausted budget before visible text arrived
                  useMinimalThinkingForNextAttempt = true;
                }
                continue;
              }

              if (
                isRecoverableToolOrTruncStop &&
                recoveryHops < MAX_RECOVERY_HOPS
              ) {
                recoveryHops += 1;
                disableToolsForNextAttempt = true;

                if (roundRawText.trim().length > 0) {
                  currentContents.push({
                    role: "model",
                    parts: [{ text: roundRawText }],
                  });
                  currentContents.push({
                    role: "user",
                    parts: [
                      {
                        text:
                          language === "en"
                            ? "Continue your answer in clear plain Markdown directly from where you left off without calling tools, without repeating previous text, and without [[EMOTION:...]]."
                            : "กรุณาตอบต่อในรูปแบบข้อความ Markdown ที่อ่านง่ายจากจุดที่ค้างไว้ทันที โดยไม่ต้องเรียกใช้เครื่องมือ ไม่ต้องทวนข้อความเดิม และไม่ต้องพิมพ์ [[EMOTION:...]]",
                      },
                    ],
                  });
                } else if (pinnedModel) {
                  // Retry cleanly on another model if current model produced 0 text
                  failedModels.add(pinnedModel);
                  pinnedModel = null;
                }
                continue;
              }

              break;
            }

            toolRoundsUsed += 1;

            // Execute each tool call and stream card payloads immediately when generated
            const toolCallSeedBase = `${Date.now()}-${iter}`;
            const functionResponseParts = await Promise.all(
              roundFunctionCalls.map(async (fc, fcIdx) => {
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

              if (fc.name === "render_mistake_review") {
                const normalizedReview = normalizeMistakeReviewToolArgs(
                  fc.args,
                  `${toolCallSeedBase}-${fcIdx}`
                );
                if (normalizedReview) {
                  emittedAnyCard = true;
                  controller.enqueue(
                    encoder.encode(
                      `data: ${JSON.stringify({ mistakeReview: normalizedReview })}\n\n`
                    )
                  );
                  return {
                    functionResponse: {
                      id: fc.id,
                      name: fc.name,
                      response: {
                        ok: true,
                        title: normalizedReview.title,
                        itemCount: normalizedReview.items.length,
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
                        "Invalid mistake review data: provide at least one item with wrongAnswer/correctAnswer.",
                    },
                  },
                };
              }

              if (fc.name === "render_data_table") {
                const normalized = normalizeTableToolArgs(
                  fc.args,
                  `${toolCallSeedBase}-${fcIdx}`
                );
                if (normalized) {
                  const mistakeReview = tryConvertTableToMistakeReview(normalized);
                  if (mistakeReview) {
                    emittedAnyCard = true;
                    controller.enqueue(
                      encoder.encode(
                        `data: ${JSON.stringify({ mistakeReview })}\n\n`
                      )
                    );
                    return {
                      functionResponse: {
                        id: fc.id,
                        name: fc.name,
                        response: {
                          ok: true,
                          title: mistakeReview.title,
                          itemCount: mistakeReview.items.length,
                        },
                      },
                    };
                  }

                  emittedAnyCard = true;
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
                  `${toolCallSeedBase}-${fcIdx}`
                );
                if (normalizedCanvas) {
                  emittedAnyCard = true;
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
                        "Invalid or empty canvas data. Do NOT pass an empty table board without populated cells—either provide populated cells/annotations/functions/shapes/lines/scene3d, or call render_data_table for text/history/comparison tables.",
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
            })
            );

            currentContents.push({
              role: "model",
              parts: roundModelParts,
            });
            currentContents.push({
              role: "user",
              parts: functionResponseParts,
            });
          }

          flushEmotionPrefixBuffer();
          flushTextFilter();

          controller.enqueue(encoder.encode("data: [DONE]\n\n"));

          await recordAndNotifyAiUsage({
            context: auditContext,
            endpoint: "chat-stream",
            outcome: "success",
            modelsUsed: Array.from(modelsUsedSet),
            usage: {
              promptTokens: totalPromptTokens,
              candidatesTokens: totalCandidatesTokens,
              thoughtTokens: totalThoughtTokens,
              cachedContentTokens: totalCachedTokens,
              outputTokens: totalCandidatesTokens + totalThoughtTokens,
              totalTokens: totalSummedTokens,
            },
            chatStats: {
              sentIncrement: 1,
              replyIncrement: 1,
              toolRounds: actualRounds,
              toolsTriggered: Array.from(toolsTriggeredSet),
              chatMode,
              attachmentSummary,
              userPromptChars,
              userPromptPreview,
              aiReplyChars: emittedReplyChars,
              aiReplyPreview: emittedReplyPreviewRaw.replace(/\s+/g, " ").slice(0, 140),
            },
            sendEmail: true,
          });

          controller.close();
        } catch (streamErr: any) {
          console.warn("Chat streaming fallback exhausted:", streamErr?.message || streamErr);
          try {
            if (emotionPrefixBuffer) {
              const buffered = emotionPrefixBuffer;
              emotionPrefixBuffer = "";
              emitTextChunk(buffered);
            }
            flushTextFilter();
          } catch {
            // ignore flush errors during error cleanup
          }
          const errMessage =
            streamErr?.message ||
            (language === "en"
              ? "An error occurred while generating the response."
              : "เกิดข้อผิดพลาดระหว่างการสร้างคำตอบ");
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ error: errMessage })}\n\n`)
          );

          await recordAndNotifyAiUsage({
            context: auditContext,
            endpoint: "chat-stream",
            outcome: "error",
            modelsUsed: Array.from(modelsUsedSet),
            usage: {
              promptTokens: totalPromptTokens,
              candidatesTokens: totalCandidatesTokens,
              thoughtTokens: totalThoughtTokens,
              cachedContentTokens: totalCachedTokens,
              outputTokens: totalCandidatesTokens + totalThoughtTokens,
              totalTokens: totalSummedTokens,
            },
            chatStats: {
              sentIncrement: 1,
              replyIncrement: 0,
              toolRounds: actualRounds,
              toolsTriggered: Array.from(toolsTriggeredSet),
              chatMode,
              attachmentSummary,
              userPromptChars,
              userPromptPreview,
              aiReplyChars: emittedReplyChars,
              aiReplyPreview: emittedReplyPreviewRaw.replace(/\s+/g, " ").slice(0, 140),
            },
            errorMessage: errMessage,
            sendEmail: true,
          });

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
