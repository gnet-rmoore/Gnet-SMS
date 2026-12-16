import React from "react";
import { displayScore, type ReviewGrade } from "../types";
import { useMarkColors } from "../hooks/useMarkColors";
import { failMarkColor, markPercent, type MarkLike } from "../lib/markTone";

/**
 * A stored mark, tinted with the school's configured fail colour when it is
 * below the pass mark. Pass marks keep their surrounding design.
 */
export function MarkScore({
  mark,
  className,
  style,
  children,
}: {
  mark: MarkLike;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}) {
  const { colors, threshold } = useMarkColors();
  const color = failMarkColor(markPercent(mark), colors, threshold);
  return (
    <span className={className} style={{ ...style, ...(color ? { color } : null) }}>
      {children ?? displayScore(mark as ReviewGrade)}
    </span>
  );
}
