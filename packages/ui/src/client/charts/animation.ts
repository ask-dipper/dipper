import type { Transition } from "motion/react";

interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
}

/** Default clip-reveal easing for cartesian charts. */
export const DEFAULT_ANIMATION_EASING = "cubic-bezier(0.85, 0, 0.15, 1)";

const DEFAULT_ANIMATION_DURATION_MS = 1100;

/** Easing and duration for axis label transitions. */
export const CHART_TWEEN_EASE = [0.85, 0, 0.15, 1] as const;
export const AXIS_TWEEN_MS = 500;

/** Crosshair indicator, tooltip dot, date pill spring. */
export const DEFAULT_TOOLTIP_SPRING: SpringConfig = { stiffness: 300, damping: 30 };

/** Floating tooltip panel spring. */
export const DEFAULT_TOOLTIP_BOX_SPRING: SpringConfig = { stiffness: 100, damping: 20 };

/** Default enter transition — matches the original line chart reveal. */
export const DEFAULT_CHART_ENTER_TRANSITION: Transition = {
  type: "tween",
  duration: DEFAULT_ANIMATION_DURATION_MS / 1000,
  ease: [0.85, 0, 0.15, 1],
};

/**
 * Clip-path width reveal must use tween — spring does not reliably animate SVG width.
 */
export function clipRevealTransition(enterTransition?: Transition): Transition {
  if (enterTransition?.type === "tween") {
    const ease = enterTransition.ease ?? DEFAULT_CHART_ENTER_TRANSITION.ease;
    return ease === undefined ? { ...enterTransition } : { ...enterTransition, ease };
  }

  const duration =
    typeof enterTransition?.duration === "number"
      ? enterTransition.duration
      : DEFAULT_ANIMATION_DURATION_MS / 1000;

  const ease = DEFAULT_CHART_ENTER_TRANSITION.ease;
  return ease === undefined ? { type: "tween", duration } : { type: "tween", duration, ease };
}
