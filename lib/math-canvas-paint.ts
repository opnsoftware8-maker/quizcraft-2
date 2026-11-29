import type {
  ChessPieceCode,
  MathBoardCellSpec,
  MathBoardSpec,
} from "@/lib/math-canvas";

const STANDARD_CHESS_START_ROWS: Record<number, ChessPieceCode[]> = {
  0: ["r", "n", "b", "q", "k", "b", "n", "r"], // rank 8 (top row = 0)
  1: ["p", "p", "p", "p", "p", "p", "p", "p"], // rank 7
  6: ["P", "P", "P", "P", "P", "P", "P", "P"], // rank 2
  7: ["R", "N", "B", "Q", "K", "B", "N", "R"], // rank 1 (bottom row = 7)
};

export function resolveBoardCells(
  board: MathBoardSpec
): Map<string, MathBoardCellSpec> {
  const map = new Map<string, MathBoardCellSpec>();

  if (board.preset === "chess_start" && board.rows === 8 && board.cols === 8) {
    Object.entries(STANDARD_CHESS_START_ROWS).forEach(([rStr, pieces]) => {
      const r = Number(rStr);
      pieces.forEach((piece, c) => {
        map.set(`${r}-${c}`, { row: r, col: c, piece });
      });
    });
  }

  if (board.cells) {
    for (const cell of board.cells) {
      const key = `${cell.row}-${cell.col}`;
      const existing = map.get(key);
      map.set(key, { ...existing, ...cell });
    }
  }

  return map;
}

/**
 * Clean geometric Staunton-inspired SVG paths (45x45 viewBox) for crisp chessboard pieces
 * without using any Unicode emoji characters.
 */
export function renderChessPiecePaths(piece: ChessPieceCode): {
  isWhite: boolean;
  paths: string[];
  circles?: Array<{ cx: number; cy: number; r: number }>;
} {
  const isWhite = piece === piece.toUpperCase();
  const kind = piece.toUpperCase();

  switch (kind) {
    case "P":
      return {
        isWhite,
        circles: [{ cx: 22.5, cy: 14.5, r: 5 }],
        paths: [
          "M 17.5 22.5 C 17.5 19.5, 27.5 19.5, 27.5 22.5 L 25.5 31 L 19.5 31 Z",
          "M 13.5 36.5 L 31.5 36.5 L 29.5 32.5 L 15.5 32.5 Z",
        ],
      };
    case "R":
      return {
        isWhite,
        paths: [
          "M 12 10 L 16 10 L 16 14 L 20.5 14 L 20.5 10 L 24.5 10 L 24.5 14 L 29 14 L 29 10 L 33 10 L 33 18 L 30 20.5 L 30 31.5 L 33.5 36.5 L 11.5 36.5 L 15 31.5 L 15 20.5 L 12 18 Z",
          "M 15 20.5 L 30 20.5 M 15 31.5 L 30 31.5",
        ],
      };
    case "N":
      return {
        isWhite,
        circles: [{ cx: 18, cy: 16.5, r: 1.3 }],
        paths: [
          "M 14 36.5 L 32.5 36.5 L 31 31.5 C 31.5 24, 30.5 14.5, 24.5 10 L 22 7.5 L 20 10.5 C 15.5 12, 11.5 17.5, 11 21.5 L 14.5 23 L 18 20.5 C 19.5 23, 17 27.5, 15.5 31.5 Z",
        ],
      };
    case "B":
      return {
        isWhite,
        circles: [{ cx: 22.5, cy: 8.5, r: 2.3 }],
        paths: [
          "M 22.5 11.5 C 16 15.5, 15 23.5, 18 29.5 L 27 29.5 C 30 23.5, 29 15.5, 22.5 11.5 Z",
          "M 13.5 36.5 L 31.5 36.5 L 29.5 32 L 15.5 32 Z",
          "M 20 18.5 L 25 23.5 M 25 18.5 L 20 23.5",
        ],
      };
    case "Q":
      return {
        isWhite,
        circles: [
          { cx: 9.5, cy: 13, r: 2 },
          { cx: 15.5, cy: 10, r: 2 },
          { cx: 22.5, cy: 8.5, r: 2.2 },
          { cx: 29.5, cy: 10, r: 2 },
          { cx: 35.5, cy: 13, r: 2 },
        ],
        paths: [
          "M 10.5 15.5 L 15 28.5 L 30 28.5 L 34.5 15.5 L 27.5 22 L 22.5 11.5 L 17.5 22 Z",
          "M 13 36.5 L 32 36.5 L 30.5 31.5 L 14.5 31.5 Z",
        ],
      };
    case "K":
    default:
      return {
        isWhite,
        paths: [
          "M 22.5 6 L 22.5 13 M 19 9.5 L 26 9.5",
          "M 22.5 14 C 18.5 14, 15.5 17.5, 16.5 21.5 L 19 29.5 L 26 29.5 L 28.5 21.5 C 29.5 17.5, 26.5 14, 22.5 14 Z",
          "M 12.5 18.5 C 10 15.5, 14 12.5, 18.5 16 M 32.5 18.5 C 35 15.5, 31 12.5, 26.5 16",
          "M 13 36.5 L 32 36.5 L 30 31.5 L 15 31.5 Z",
        ],
      };
  }
}
