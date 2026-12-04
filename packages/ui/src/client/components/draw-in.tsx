// The draw-in (DESIGN.md, "Motion"): a chart draws in the first time it shows its data on a page,
// and never again there. A new filter, date range, or window size redraws it in place, and so does
// closing and reopening the chat. With reduced motion on, as in an export's browser
// (core's render.ts), nothing draws in.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { EASE, REVEAL_MS, useReducedMotion } from "../motion.ts";

/** How long a chart takes to draw in. */
export { REVEAL_MS };
/** Quick to start and soft to land. */
export const REVEAL_EASE = EASE;

/** Bklit spreads its bars' starts over 40% of its duration, past which the last one still grows. */
const STAGGERED = 1.4;

/** A draw-in's timing, as motion takes it. */
interface Tween {
  readonly type: "tween";
  /** In seconds. */
  readonly duration: number;
  readonly ease: [number, number, number, number];
}

/** One tween over `ms` milliseconds, or undefined at 0, when nothing moves. */
const tween = (ms: number): Tween | undefined =>
  ms > 0 ? { type: "tween", duration: ms / 1000, ease: REVEAL_EASE } : undefined;

/** The props a Bklit chart takes for its draw-in. */
interface RevealMotion {
  readonly animationDuration: number;
  readonly enterTransition: Tween | undefined;
}

/**
 * How a Bklit chart draws in over `reveal` milliseconds, in the props its charts take. Marks that
 * start one after another, as bars do, are `staggered`: the last ends when the draw-in does. At 0
 * the chart is drawn still.
 */
export function revealMotion(reveal: number, staggered = false): RevealMotion {
  const span = staggered ? reveal / STAGGERED : reveal;
  return { animationDuration: span, enterTransition: tween(span) };
}

/** How one mark is uncovered over the whole of `reveal` milliseconds, or undefined at 0. */
export const uncover = (reveal: number): Tween | undefined => tween(reveal);

interface Drawn {
  /** The charts that have drawn in, each by its scope's names and then its own. */
  readonly charts: Set<string>;
  readonly scope: string;
}

const DrawnContext = createContext<Drawn | undefined>(undefined);

/** Remembers which charts under it have drawn in, for as long as it stays on the page. */
export function DrawnProvider({ children }: { children: ReactNode }): ReactNode {
  const [charts] = useState(() => new Set<string>());
  const drawn = useMemo(() => ({ charts, scope: "" }), [charts]);
  return <DrawnContext.Provider value={drawn}>{children}</DrawnContext.Provider>;
}

/** Keeps the charts under it apart from others of the same name, as two answers' charts are. */
export function DrawnScope({ id, children }: { id: string; children: ReactNode }): ReactNode {
  const outer = useContext(DrawnContext);
  const drawn = useMemo(
    () => (outer === undefined ? undefined : { ...outer, scope: `${outer.scope}${id}/` }),
    [outer, id],
  );
  return <DrawnContext.Provider value={drawn}>{children}</DrawnContext.Provider>;
}

/**
 * How long the chart named `id` takes to draw in, in milliseconds: none when it has drawn in
 * before, or with reduced motion on. The answer holds for as long as the chart stays on the page,
 * so a draw-in under way runs to its end. Without a provider or a name, every showing draws in.
 */
export function useDrawIn(id: string | undefined): number {
  const drawn = useContext(DrawnContext);
  const still = useReducedMotion();
  const name = drawn === undefined || id === undefined ? undefined : `${drawn.scope}${id}`;
  const [reveal] = useState(() =>
    still || (name !== undefined && drawn?.charts.has(name) === true) ? 0 : REVEAL_MS,
  );
  useEffect(() => {
    if (name !== undefined) {
      drawn?.charts.add(name);
    }
  }, [drawn, name]);
  return reveal;
}
