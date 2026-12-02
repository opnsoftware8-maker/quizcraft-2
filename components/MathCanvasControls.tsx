"use client";

import React from "react";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import type { MathCanvasData } from "@/lib/math-canvas";
import type { MathCanvasPlayer } from "@/hooks/useMathCanvasPlayer";

interface MathCanvasControlsProps {
  canvas: MathCanvasData;
  player: MathCanvasPlayer;
  language: string;
  compact?: boolean;
}

const BTN =
  "min-w-[36px] min-h-[36px] rounded-lg inline-flex items-center justify-center text-[#1F1E1D] hover:bg-[#EFECE4] disabled:opacity-40 disabled:hover:bg-transparent transition-colors cursor-pointer disabled:cursor-default";

export function MathCanvasControls({
  canvas,
  player,
  language,
  compact = false,
}: MathCanvasControlsProps) {
  const en = language === "en";
  const { params, steps, animation } = canvas;
  const currentStep = steps?.[player.step - 1];

  return (
    <div
      className={`shrink-0 flex flex-col gap-2 bg-[#FAF9F5] border-t border-[#E5E3DC] px-3 py-2 ${
        compact ? "" : "max-h-[45%] overflow-y-auto"
      }`}
    >
      {steps && steps.length > 0 && currentStep && (
        <div className="flex items-start gap-2 rounded-xl bg-white border border-[#E5E3DC] p-2">
          <button
            type="button"
            className={BTN}
            onClick={() => player.goStep(-1)}
            disabled={player.step <= 1}
            aria-label={en ? "Previous step" : "ขั้นก่อนหน้า"}
          >
            <ChevronLeft className="w-4 h-4" />
          </button>
          <div className="flex-1 min-w-0 py-1">
            <p className="text-[11px] font-medium text-[#6B6A65] tabular-nums">
              {en ? "Step" : "ขั้นที่"} {player.step}/{player.stepCount}
            </p>
            <p className="text-sm font-semibold text-[#1F1E1D] break-words">
              {currentStep.title}
            </p>
            {currentStep.description && (
              <p className="mt-0.5 text-xs text-[#4B4A46] leading-relaxed break-words">
                {currentStep.description}
              </p>
            )}
          </div>
          <button
            type="button"
            className={BTN}
            onClick={() => player.goStep(1)}
            disabled={player.step >= player.stepCount}
            aria-label={en ? "Next step" : "ขั้นถัดไป"}
          >
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {animation && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className={BTN}
            onClick={player.togglePlay}
            aria-label={
              player.playing ? (en ? "Pause" : "หยุด") : en ? "Play" : "เล่น"
            }
          >
            {player.playing ? (
              <Pause className="w-4 h-4" />
            ) : (
              <Play className="w-4 h-4" />
            )}
          </button>
          <button
            type="button"
            className={BTN}
            onClick={player.restart}
            aria-label={en ? "Restart" : "เริ่มใหม่"}
          >
            <RotateCcw className="w-4 h-4" />
          </button>
          <input
            type="range"
            className="flex-1 accent-[#1F1E1D] h-6"
            min={animation.tMin}
            max={animation.tMax}
            step={(animation.tMax - animation.tMin) / 200}
            value={player.time}
            onChange={(e) => {
              if (player.playing) player.togglePlay();
              player.seek(Number(e.target.value));
            }}
            aria-label={en ? "Time" : "เวลา"}
          />
          <span className="text-[11px] font-medium text-[#1F1E1D] tabular-nums min-w-[52px] text-right">
            T = {Number(player.time.toFixed(2))}
          </span>
        </div>
      )}

      {params && params.length > 0 && (
        <div className="flex flex-col gap-1">
          {params.map((p) => (
            <label key={p.name} className="flex items-center gap-2">
              <span className="text-xs font-medium text-[#1F1E1D] w-[34%] sm:w-[28%] truncate">
                {p.label}
              </span>
              <input
                type="range"
                className="flex-1 accent-[#1F1E1D] h-6"
                min={p.min}
                max={p.max}
                step={p.step}
                value={player.values[p.name] ?? p.value}
                onChange={(e) => player.setParam(p.name, Number(e.target.value))}
              />
              <span className="text-[11px] font-medium text-[#1F1E1D] tabular-nums min-w-[60px] text-right">
                {Number((player.values[p.name] ?? p.value).toFixed(3))}
                {p.unit ? ` ${p.unit}` : ""}
              </span>
            </label>
          ))}
          <button
            type="button"
            onClick={player.resetParams}
            className="self-end min-h-[32px] px-2 rounded-lg text-[11px] font-medium text-[#6B6A65] hover:bg-[#EFECE4] hover:text-[#1F1E1D] inline-flex items-center gap-1 transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3 h-3" />
            {en ? "Reset values" : "คืนค่าเริ่มต้น"}
          </button>
        </div>
      )}

      {player.readouts.length > 0 && (
        <div className="grid grid-cols-2 gap-1.5">
          {player.readouts.map((r, idx) => (
            <div
              key={`${r.label}-${idx}`}
              className="rounded-lg bg-white border border-[#E5E3DC] px-2 py-1"
            >
              <p className="text-[10px] text-[#6B6A65] truncate">{r.label}</p>
              <p className="text-sm font-semibold text-[#1F1E1D] tabular-nums">
                {r.value}
                {r.unit ? (
                  <span className="text-[11px] font-medium text-[#6B6A65]">
                    {" "}
                    {r.unit}
                  </span>
                ) : null}
              </p>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
