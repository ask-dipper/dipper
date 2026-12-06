"use client";

import type { Transition } from "motion/react";
import { motion } from "motion/react";
import type { ReactNode } from "react";
import { clipRevealTransition } from "./animation.ts";

export interface ChartRevealClipProps {
  readonly clipPathId: string;
  readonly height: number;
  readonly targetWidth: number;
  readonly enterTransition?: Transition | undefined;
  /** Bumps when motion settings change to replay the reveal. */
  readonly revealEpoch: number;
  /** Extra inset around the clip rect so edge glyphs are not cut off. */
  readonly padding?: number | undefined;
  /** When false, clip stays at full width (no grow animation). */
  readonly animating?: boolean | undefined;
}

/**
 * Left-to-right clip reveal for cartesian series.
 */
export function ChartRevealClip({
  clipPathId,
  height,
  targetWidth,
  enterTransition,
  revealEpoch,
  padding = 0,
  animating = true,
}: ChartRevealClipProps): ReactNode {
  const transition = clipRevealTransition(enterTransition);
  const paddedWidth = Math.max(0, targetWidth + padding * 2);
  const paddedHeight = height + padding * 2;

  if (!animating) {
    return (
      <clipPath id={clipPathId}>
        <rect height={paddedHeight} width={paddedWidth} x={-padding} y={-padding} />
      </clipPath>
    );
  }

  return (
    <clipPath id={clipPathId}>
      <motion.rect
        animate={{ width: paddedWidth }}
        height={paddedHeight}
        initial={{ width: 0 }}
        key={`reveal-${String(revealEpoch)}`}
        transition={transition}
        width={paddedWidth}
        x={-padding}
        y={-padding}
      />
    </clipPath>
  );
}
