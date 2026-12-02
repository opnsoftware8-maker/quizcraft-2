"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MathCanvasData } from "@/lib/math-canvas";
import {
  CanvasScope,
  createCanvasResolver,
  evaluateReadouts,
} from "@/lib/math-canvas-dynamic";

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/**
 * Holds the live state of one teaching canvas: slider values, animation
 * clock T, current step. Returns a resolved (static) canvas for rendering.
 */
export function useMathCanvasPlayer(canvas: MathCanvasData) {
  const params = canvas.params;
  const steps = canvas.steps;
  const anim = canvas.animation;
  const stepCount = steps?.length ?? 0;

  const [values, setValues] = useState<Record<string, number>>(() =>
    Object.fromEntries((params ?? []).map((p) => [p.name, p.value]))
  );
  const [step, setStep] = useState<number>(stepCount > 0 ? 1 : 0);
  const [time, setTime] = useState<number>(anim?.tMin ?? 0);
  const [playing, setPlaying] = useState<boolean>(
    () => Boolean(anim?.autoplay) && !prefersReducedMotion()
  );
  const timeRef = useRef<number>(anim?.tMin ?? 0);
  const [resolver] = useState(() => createCanvasResolver());

  useEffect(() => {
    if (!playing || !anim) return;
    const span = anim.tMax - anim.tMin;
    let raf = 0;
    let last = performance.now();
    let lastCommit = 0;

    const tick = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      let next = timeRef.current + (dt * span) / anim.durationSec;
      if (next >= anim.tMax) {
        if (anim.loop) {
          next = anim.tMin + ((next - anim.tMin) % span);
        } else {
          timeRef.current = anim.tMax;
          setTime(anim.tMax);
          setPlaying(false);
          return;
        }
      }
      timeRef.current = next;
      if (now - lastCommit >= 33) {
        lastCommit = now;
        setTime(next);
      }
      raf = requestAnimationFrame(tick);
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, anim]);

  const seek = useCallback((t: number) => {
    timeRef.current = t;
    setTime(t);
  }, []);

  const togglePlay = useCallback(() => {
    if (!anim) return;
    if (!playing && timeRef.current >= anim.tMax) {
      timeRef.current = anim.tMin;
      setTime(anim.tMin);
    }
    setPlaying((p) => !p);
  }, [anim, playing]);

  const restart = useCallback(() => {
    if (!anim) return;
    timeRef.current = anim.tMin;
    setTime(anim.tMin);
  }, [anim]);

  const setParam = useCallback((name: string, v: number) => {
    setValues((prev) => ({ ...prev, [name]: v }));
  }, []);

  const resetParams = useCallback(() => {
    setValues(Object.fromEntries((params ?? []).map((p) => [p.name, p.value])));
  }, [params]);

  const goStep = useCallback(
    (delta: number) => {
      setStep((s) => Math.max(1, Math.min(stepCount, s + delta)));
    },
    [stepCount]
  );

  const scope: CanvasScope = useMemo(
    () => ({ ...values, T: anim ? time : 0 }),
    [values, time, anim]
  );

  const resolved = useMemo(
    () => resolver(canvas, scope, stepCount > 0 ? step : null),
    [resolver, canvas, scope, step, stepCount]
  );

  const readouts = useMemo(
    () => evaluateReadouts(canvas.readouts, scope),
    [canvas.readouts, scope]
  );

  return {
    resolved,
    values,
    setParam,
    resetParams,
    step,
    stepCount,
    goStep,
    setStep,
    time,
    seek,
    playing,
    togglePlay,
    restart,
    readouts,
  };
}

export type MathCanvasPlayer = ReturnType<typeof useMathCanvasPlayer>;
