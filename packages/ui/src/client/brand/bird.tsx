// Dipper's mark (concept/interface.md, "One bird per area of the screen"): plain geometry in the
// accent color. A head circle, a wide beak that overlaps it, an eye centered in the head, and a
// pupil centered in the eye. It is prototypes/look-and-feel/bird/bird.svg with the colors taken
// from the theme's tokens.
//
// While the agent works, the bird thinks and dips: it tips forward on the head's center to
// drink, comes back, waits, and dips again, on an uneven beat so it reads as thinking and not as
// a clock. Each dip sends one ripple out from where the beak touches down. Meanwhile its pupil
// glances up or to the left, and it blinks. For someone who asked for less motion, the bird holds
// a tilt and there is no ripple.
//
// The chat's idle birds, the big one of an empty chat and the one under the newest reply, blink
// now and then. The logo and search's bird hold still.
//
// The moves are loops of keyframes in styles.css ("The working bird"). The dips, the glances, and
// the blinks each loop at a different length, so they drift against each other, and each bird
// starts at a point in them picked by chance, so no two turns open with the same moves.
import { useState, type ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";

/** The mark's shapes on a 100 by 100 canvas. tab-icon.ts draws the same ones. */
export const MARK = {
  beak: "54,28 92,50 54,72",
  center: { cx: 42, cy: 50 },
  head: 32,
  eye: 11.5,
  pupil: 5.2,
};

/** Where the beak's tip touches down at the bottom of a dip, and how wide its ripple spreads. */
const RIPPLE = { cx: 71, cy: 94, rx: 30, ry: 8 };

const BODY =
  "origin-[42px_50px] transform-view animate-bird-work motion-reduce:animate-none motion-reduce:rotate-[30deg]";
const PUPIL = "transform-view animate-bird-glance motion-reduce:animate-none";
/** The eye and its pupil close to a line and open again: the idle blink, and the working one. */
const EYE = "origin-[42px_50px] transform-view motion-reduce:animate-none";
const BLINK = `${EYE} animate-bird-blink`;
const WORK_BLINK = `${EYE} animate-bird-work-blink`;
const RIPPLE_LOOK =
  "origin-[71px_94px] transform-view animate-bird-ripple fill-none stroke-water opacity-0 motion-reduce:hidden";

interface BirdProps {
  /** Width and height in pixels: 32 in the top bar (the default), 48 as the chat avatar. */
  readonly size?: number;
  /** The bird's name for screen readers. Leave it out beside text that says the same. */
  readonly title?: string;
  /** Thinking, dipping, and blinking, while the agent works. */
  readonly working?: boolean;
  /** Blinking now and then while it holds still, as the chat's idle birds do. */
  readonly blinks?: boolean;
  readonly className?: string;
}

/** How long the loops take to line up again, in seconds: 12 for the dips, 17 and 7 beside them. */
const DRIFT_S = 12 * 17 * 7;

/** Where in its loops a bird starts, as a delay before now that every moving part shares. */
function useStart(moving: boolean): { readonly animationDelay: string } | undefined {
  const [at] = useState(() => Math.round(Math.random() * DRIFT_S));
  return moving ? { animationDelay: `-${String(at)}s` } : undefined;
}

function eyeLook(working: boolean, blinks: boolean): string | undefined {
  if (working) {
    return WORK_BLINK;
  }
  return blinks ? BLINK : undefined;
}

export function Bird(props: BirdProps): ReactNode {
  const { size = 32, title, working = false, blinks = false, className } = props;
  const start = useStart(working || blinks);
  const name = title === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": title };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={cn("shrink-0", working && "overflow-visible", className)}
      {...name}
    >
      {working ? (
        <ellipse
          {...RIPPLE}
          strokeWidth={5}
          className={RIPPLE_LOOK}
          style={start}
          data-bird-ripple
        />
      ) : null}
      <g className={working ? BODY : undefined} style={start}>
        <polygon points={MARK.beak} className="fill-brand" />
        <circle {...MARK.center} r={MARK.head} className="fill-brand" />
        <g className={eyeLook(working, blinks)} style={start} data-bird-eye>
          <circle {...MARK.center} r={MARK.eye} className="fill-bird-eye" />
          <circle
            {...MARK.center}
            r={MARK.pupil}
            className={cn("fill-bird-pupil", working && PUPIL)}
            style={start}
          />
        </g>
      </g>
    </svg>
  );
}
