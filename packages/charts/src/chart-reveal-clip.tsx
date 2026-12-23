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
  /** When false, clip stays at full width (no grow animation). */
  readonly animating: boolean;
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
  animating,
}: ChartRevealClipProps): ReactNode {
  const transition = clipRevealTransition(enterTransition);

  if (!animating) {
    return (
      <clipPath id={clipPathId}>
        <rect height={height} width={targetWidth} />
      </clipPath>
    );
  }

  return (
    <clipPath id={clipPathId}>
      <motion.rect
        animate={{ width: targetWidth }}
        height={height}
        initial={{ width: 0 }}
        key={`reveal-${String(revealEpoch)}`}
        transition={transition}
        width={targetWidth}
      />
    </clipPath>
  );
}
