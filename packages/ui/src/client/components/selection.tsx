import { motion } from "motion/react";
import type { ReactNode } from "react";
import { EASE, MOVE_MS, useReducedMotion } from "../motion.ts";

/** The selected item's background or underline, shared between siblings as selection moves. */
export function Selection({
  group,
  className,
}: {
  readonly group: string;
  readonly className: string;
}): ReactNode {
  const still = useReducedMotion();
  return (
    <motion.span
      aria-hidden="true"
      {...(still ? {} : { layoutId: group })}
      transition={{ type: "tween", duration: MOVE_MS / 1000, ease: EASE }}
      className={`pointer-events-none absolute ${className}`}
    />
  );
}
