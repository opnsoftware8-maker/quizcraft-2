"use client";

import React, { useEffect, useRef } from "react";
import katex from "katex";

interface MathLatexLabelProps {
  content: string;
  isLatex?: boolean;
  displayMode?: boolean;
  className?: string;
}

export const MathLatexLabel = React.memo(function MathLatexLabel({
  content,
  isLatex = false,
  displayMode = false,
  className = "",
}: MathLatexLabelProps) {
  const containerRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || !isLatex) return;

    const sanitized = content
      .trim()
      .replace(/^\$\$([\s\S]*)\$\$$/, "$1")
      .replace(/^\$([\s\S]*)\$$/, "$1")
      .trim();

    try {
      katex.render(sanitized, el, {
        throwOnError: false,
        displayMode,
        strict: false,
        trust: false,
      });
    } catch {
      el.textContent = sanitized;
    }
  }, [content, isLatex, displayMode]);

  if (!isLatex) {
    return <span className={className}>{content}</span>;
  }

  return <span ref={containerRef} className={className} />;
});
