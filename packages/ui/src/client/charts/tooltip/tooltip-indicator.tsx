"use client";

import { motion, useSpring } from "motion/react";
import { type ReactNode, useEffect } from "react";
import { DEFAULT_TOOLTIP_SPRING } from "../animation.ts";
import { chartCssVars } from "../chart-context.tsx";

const GRADIENT_ID = "tooltip-indicator-gradient";
/** The crosshair's width in pixels. */
const LINE_WIDTH = 1;
/** Opacity stops that fade the crosshair out at its top and bottom. */
const FADE_STOPS = [
  { offset: "0%", opacity: 0 },
  { offset: "10%", opacity: 1 },
  { offset: "90%", opacity: 1 },
  { offset: "100%", opacity: 0 },
] as const;

export interface TooltipIndicatorProps {
  /** X position in pixels (center of the indicator) */
  readonly x: number;
  /** Height of the indicator */
  readonly height: number;
  /** Whether the indicator is visible */
  readonly visible: boolean;
  /** Animate position with a spring. */
  readonly animate: boolean;
}

/** The vertical crosshair at the hovered x, fading out at both ends. */
export function TooltipIndicator(props: TooltipIndicatorProps): ReactNode {
  if (!props.visible) {
    return null;
  }
  return <TooltipIndicatorInner {...props} />;
}

function TooltipIndicatorInner({ x, height, animate }: TooltipIndicatorProps): ReactNode {
  const rectX = x - LINE_WIDTH / 2;
  const animatedX = useSpring(rectX, DEFAULT_TOOLTIP_SPRING);
  useEffect(() => {
    animatedX.set(rectX);
  }, [animatedX, rectX]);
  const fill = `url(#${GRADIENT_ID})`;
  return (
    <g>
      <defs>
        <linearGradient id={GRADIENT_ID} x1="0%" x2="0%" y1="0%" y2="100%">
          {FADE_STOPS.map((stop) => (
            <stop
              key={stop.offset}
              offset={stop.offset}
              style={{ stopColor: chartCssVars.crosshair, stopOpacity: stop.opacity }}
            />
          ))}
        </linearGradient>
      </defs>
      {animate ? (
        <motion.rect fill={fill} height={height} width={LINE_WIDTH} x={animatedX} y={0} />
      ) : (
        <rect fill={fill} height={height} width={LINE_WIDTH} x={rectX} y={0} />
      )}
    </g>
  );
}

TooltipIndicator.displayName = "TooltipIndicator";
