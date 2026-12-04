"use client";

import { motion, useSpring } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { DEFAULT_TOOLTIP_SPRING } from "../animation.ts";
import { chartCssVars } from "../chart-context.tsx";

const DOT_RADIUS = 5;
const DOT_STROKE_WIDTH = 2;

export interface TooltipDotProps {
  readonly x: number;
  readonly y: number;
  readonly color: string;
}

/** A dot on the hovered point of one line, following the pointer with a spring. */
export function TooltipDot({ x, y, color }: TooltipDotProps): ReactNode {
  const animatedX = useSpring(x, DEFAULT_TOOLTIP_SPRING);
  const animatedY = useSpring(y, DEFAULT_TOOLTIP_SPRING);
  useEffect(() => {
    animatedX.set(x);
    animatedY.set(y);
  }, [animatedX, animatedY, x, y]);
  return (
    <motion.circle
      cx={animatedX}
      cy={animatedY}
      fill={color}
      r={DOT_RADIUS}
      stroke={chartCssVars.background}
      strokeWidth={DOT_STROKE_WIDTH}
    />
  );
}

TooltipDot.displayName = "TooltipDot";
