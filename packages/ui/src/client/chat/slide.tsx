// Fade the popup without reserving any space in the page layout.
import { AnimatePresence, motion, useIsPresent } from "motion/react";
import type { ReactNode } from "react";
import { EASE, MOVE_MS, useReducedMotion } from "../motion.ts";

/** Quick out of the gate and soft to land, so a press of ⌘J is answered at once. */
const SLIDE = { type: "tween", duration: MOVE_MS / 1000, ease: EASE } as const;
const STILL = { duration: 0 } as const;

const SHUT = { "--chat-opacity": 0 };
const OPEN = { "--chat-opacity": 1 };

function Popup({ children }: { children: ReactNode }): ReactNode {
  // False once the panel is asked to close, while it fades out.
  const staying = useIsPresent();
  const still = useReducedMotion();
  return (
    <motion.div
      className="contents"
      // With reduced motion it starts open, with no fade.
      initial={still ? false : SHUT}
      animate={OPEN}
      exit={SHUT}
      transition={still ? STILL : SLIDE}
      // A panel on its way out takes no keys and no clicks, and no reader finds it.
      inert={!staying}
      aria-hidden={staying ? undefined : true}
    >
      {children}
    </motion.div>
  );
}

export function Slide({ open, children }: { open: boolean; children: ReactNode }): ReactNode {
  return (
    <AnimatePresence initial={false}>
      {open ? <Popup key="panel">{children}</Popup> : null}
    </AnimatePresence>
  );
}
