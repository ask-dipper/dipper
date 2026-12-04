"use client";

import { motion, type Variants } from "motion/react";
import { useReducedMotion } from "../motion.ts";
import { type ComponentProps, type ReactNode, useCallback } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

export type ShimmeringTextProps = Omit<ComponentProps<typeof motion.span>, "children"> & {
  /** The text to render with the shimmering effect. */
  text: string;
};

/** Seconds for one shimmer cycle. */
const DURATION = 1;

export function ShimmeringText({ text, className, ...props }: ShimmeringTextProps): ReactNode {
  const stopped = useReducedMotion();

  const createCharVariants = useCallback(
    (charIndex: number): Variants => ({
      running: {
        color: ["var(--color)", "var(--shimmering-color)", "var(--color)"],
        transition: {
          duration: DURATION,
          repeat: Number.POSITIVE_INFINITY,
          repeatType: "loop",
          repeatDelay: text.length * 0.05,
          delay: (charIndex * DURATION) / text.length,
          ease: "easeInOut",
        },
      },
      stopped: {
        color: "var(--color)",
        transition: {
          duration: DURATION * 0.5,
          ease: "easeOut",
        },
      },
    }),
    [text.length],
  );

  return (
    <motion.span
      className={cn(
        "min-w-0 select-none leading-snug wrap-anywhere",
        "[--color:var(--muted-foreground)] [--shimmering-color:var(--foreground)]",
        className,
      )}
      {...props}
    >
      {text.split("").map((char, index) => (
        <motion.span
          animate={stopped ? "stopped" : "running"}
          aria-hidden
          initial="stopped"
          key={`${String(index)}-${char}`}
          variants={createCharVariants(index)}
        >
          {char}
        </motion.span>
      ))}
      <span className="sr-only">{text}</span>
    </motion.span>
  );
}
