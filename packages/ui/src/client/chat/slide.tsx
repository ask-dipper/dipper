// The chat panel's way in and out (concept/chat.md): it slides in from the page's right edge as
// the page narrows, and back out as the page widens. The strip it slides in grows from no width
// to the panel's own, and the panel keeps its width inside it. With reduced motion on, it is there
// or gone without moving.
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { EASE, MOVE_MS, useReducedMotion } from "../motion.ts";

/** Quick out of the gate and soft to land, so a press of ⌘J is answered at once. */
const SLIDE = { type: "tween", duration: MOVE_MS / 1000, ease: EASE } as const;
const STILL = { duration: 0 } as const;

const SHUT = { width: 0 };
const OPEN = { width: "auto" };

function Strip({ children }: { children: ReactNode }): ReactNode {
  // False once the panel is asked to close, while it slides shut.
  const staying = useIsPresent();
  const still = useReducedMotion();
  const [moving, setMoving] = useState(true);
  return (
    <motion.div
      // With reduced motion it starts open, with nothing to clip.
      initial={still ? false : SHUT}
      animate={OPEN}
      exit={SHUT}
      transition={still ? STILL : SLIDE}
      onAnimationStart={() => {
        setMoving(true);
      }}
      onAnimationComplete={() => {
        setMoving(false);
      }}
      // A panel on its way out takes no keys and no clicks, and no reader finds it.
      inert={!staying}
      aria-hidden={staying ? undefined : true}
      // Clipped only while it moves, when the panel is wider than the strip. At rest the panel's
      // resize handle and shadow reach past the strip's edge.
      className={cn("shrink-0", ((moving && !still) || !staying) && "overflow-x-clip")}
    >
      {children}
    </motion.div>
  );
}

/** Slides `children`, the docked panel, in while `open` and out when not. */
export function Slide({ open, children }: { open: boolean; children: ReactNode }): ReactNode {
  return (
    <AnimatePresence initial={false}>
      {open ? <Strip key="panel">{children}</Strip> : null}
    </AnimatePresence>
  );
}
