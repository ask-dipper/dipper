// Dipper's mark (concept/interface.md, "One bird per area of the screen"): plain geometry in the
// accent color. A head circle, a wide beak that overlaps it, an eye centered in the head, and a
// pupil centered in the eye. A copy of Dipper's brand/bird.tsx, with the colors taken from the
// theme's tokens.
//
// While the agent works, the bird thinks and dips: it tips forward on the head's center to
// drink, comes back, waits, and dips again, on an uneven beat so it reads as thinking and not as
// a clock. Each dip sends one ripple out from where the beak touches down. Meanwhile its pupil
// glances up or to the left, and it blinks. For someone who asked for less motion, the bird holds
// a tilt and there is no ripple.
//
// The chat's idle birds, the big one of an empty chat and the one under the newest reply, blink
// now and then. The logo and search's bird hold still. The bird that signs a query card in an
// outside chat app blinks once when the signature is hovered.
//
// The moves are loops of keyframes in styles.css ("The working bird"). The dips, the glances, and
// the blinks each loop at a different length, so they drift against each other, and each bird
// starts at a point in them picked by chance, so no two turns open with the same moves.
import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "./cn.ts";
import { EASE_CSS, MOVE_MS, useReducedMotion } from "./motion.ts";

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
const HOVER_BLINK = `${EYE} motion-safe:group-hover/bird:animate-bird-hover-blink motion-safe:group-focus-visible/logo:animate-bird-hover-blink`;
const RIPPLE_LOOK =
  "origin-[71px_94px] transform-view animate-bird-ripple fill-none stroke-water opacity-0 motion-reduce:hidden";

/** Max pupil travel inside the 11.5px eye (5.2px pupil) so a crisp white rim stays visible. */
const MAX_PUPIL = 4.2;
/** Max subtle head tilt in degrees when following a nearby pointer. */
const MAX_TILT = 8;

interface BirdProps {
  /** Width and height in pixels: 32 in the top bar (the default), 48 as the chat avatar. */
  readonly size?: number;
  /** The bird's name for screen readers. Leave it out beside text that says the same. */
  readonly title?: string;
  /** Thinking, dipping, and blinking, while the agent works. */
  readonly working?: boolean;
  /** Blinking now and then while it holds still, as the chat's idle birds do. */
  readonly blinks?: boolean;
  /** Gently tracks a nearby pointer and blinks once on hover, as the top-bar bird does. */
  readonly followsPointer?: boolean;
  /** Blinks once while a parent marked `group/bird` is hovered, as a query card's signature does. */
  readonly blinksOnHover?: boolean;
  /** The fill class for the head and beak. Dipper's own bird wears the accent color. */
  readonly tone?: string;
  /** Something the bird wears or holds, drawn on the same canvas so it moves with the head. */
  readonly wear?: ReactNode;
  readonly className?: string;
}

interface FollowRefs {
  readonly svg: RefObject<SVGSVGElement | null>;
  readonly head: RefObject<SVGGElement | null>;
  readonly pupil: RefObject<SVGCircleElement | null>;
}

/** Tracks a nearby pointer with the pupil and a gentle head tilt, relaxing smoothly when far. */
function useFollowPointer(active: boolean, size: number): FollowRefs {
  const svg = useRef<SVGSVGElement>(null);
  const head = useRef<SVGGElement>(null);
  const pupil = useRef<SVGCircleElement>(null);
  useEffect(() => {
    const headEl = head.current;
    const pupilEl = pupil.current;
    if (!active || headEl === null || pupilEl === null) {
      return undefined;
    }
    const relax = `transform ${String(MOVE_MS)}ms ${EASE_CSS}`;
    let tracking = false;
    const reset = (): void => {
      if (!tracking) {
        return;
      }
      tracking = false;
      headEl.style.transition = relax;
      pupilEl.style.transition = relax;
      headEl.style.transform = "";
      pupilEl.style.transform = "";
    };
    const radius = Math.max(240, size * 4.5);
    const onMove = (event: PointerEvent): void => {
      const box = svg.current?.getBoundingClientRect();
      if (box === undefined) {
        return;
      }
      const dx = event.clientX - (box.left + box.width * 0.42);
      const dy = event.clientY - (box.top + box.height * 0.5);
      const dist = Math.hypot(dx, dy);
      if (event.pointerType === "touch" || dist > radius) {
        reset();
        return;
      }
      tracking = true;
      const outer = 1 - Math.max(0, (dist - radius * 0.65) / (radius * 0.35));
      const inner = Math.min(1, dist / Math.max(12, size * 0.35));
      const strength = outer * inner;
      const angle = Math.atan2(dy, dx);
      headEl.style.transition = "transform 90ms ease-out";
      pupilEl.style.transition = "transform 70ms ease-out";
      headEl.style.transform = `rotate(${(Math.sin(angle) * MAX_TILT * strength).toFixed(2)}deg)`;
      pupilEl.style.transform = `translate(${(Math.cos(angle) * MAX_PUPIL * strength).toFixed(2)}px, ${(Math.sin(angle) * MAX_PUPIL * strength).toFixed(2)}px)`;
    };
    window.addEventListener("pointermove", onMove, { passive: true });
    document.documentElement.addEventListener("pointerleave", reset);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("pointermove", onMove);
      document.documentElement.removeEventListener("pointerleave", reset);
      window.removeEventListener("blur", reset);
      reset();
      headEl.style.transition = "";
      pupilEl.style.transition = "";
    };
  }, [active, size]);
  return { svg, head, pupil };
}

/** How long the loops take to line up again, in seconds: 12 for the dips, 17 and 7 beside them. */
const DRIFT_S = 12 * 17 * 7;

/**
 * Where in its loops a bird starts, as a delay before now that every moving part shares. The page
 * is drawn ahead of time, so the start comes from the bird's size rather than chance: the browser
 * then gets the same delay the HTML already has, and birds of different sizes still drift apart.
 */
function useStart(moving: boolean, size: number): { readonly animationDelay: string } | undefined {
  const at = Math.round((size * 97) % DRIFT_S);
  return moving ? { animationDelay: `-${String(at)}s` } : undefined;
}

function eyeLook(working: boolean, blinks: boolean, hoverBlink: boolean): string | undefined {
  if (working) {
    return WORK_BLINK;
  }
  if (blinks) {
    return BLINK;
  }
  return hoverBlink ? HOVER_BLINK : undefined;
}

function useBird(props: BirdProps) {
  const {
    size = 32,
    title,
    working = false,
    blinks = false,
    followsPointer = false,
    className,
  } = props;
  const still = useReducedMotion();
  const follow = followsPointer && !working && !still;
  const name = title === undefined ? { "aria-hidden": true } : { role: "img", "aria-label": title };
  // A working bird's own blink wins over the hover one (eyeLook).
  const hoverBlink = follow || props.blinksOnHover === true;
  return { size, working, blinks, follow, hoverBlink, name, className };
}

export function Bird(props: BirdProps): ReactNode {
  const { size, working, blinks, follow, hoverBlink, name, className } = useBird(props);
  const { tone = "fill-brand", wear } = props;
  const { svg, head, pupil } = useFollowPointer(follow, size);
  const start = useStart(working || blinks, size);
  return (
    <svg
      ref={svg}
      width={size}
      height={size}
      viewBox="0 0 100 100"
      className={cn(
        "shrink-0",
        follow && "group/bird",
        (working || follow) && "overflow-visible",
        className,
      )}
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
      <g
        ref={head}
        className={working ? BODY : follow ? "origin-[42px_50px] transform-view" : undefined}
        style={start}
      >
        <polygon points={MARK.beak} className={tone} />
        <circle {...MARK.center} r={MARK.head} className={tone} />
        <g className={eyeLook(working, blinks, hoverBlink)} style={start} data-bird-eye>
          <circle {...MARK.center} r={MARK.eye} className="fill-bird-eye" />
          <circle
            ref={pupil}
            {...MARK.center}
            r={MARK.pupil}
            className={cn("fill-bird-pupil", working && PUPIL)}
            style={start}
          />
        </g>
        {wear}
      </g>
    </svg>
  );
}
