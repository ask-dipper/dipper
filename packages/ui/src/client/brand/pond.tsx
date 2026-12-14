// The picture on an empty page, an empty chat or the bigger-screen notice: the bird at the
// edge of a small pond, with reeds at either side and rings spreading slowly across the water. It
// is the one bird of its area, and decoration beside the words under it, so a screen reader skips
// it. For someone who asked for less motion the water is still.
import { useId, type ReactNode } from "react";
import { Bird } from "./bird.tsx";

/** Where a ring starts, past the bird's beak, on the 220 by 140 canvas. */
const RING = { cx: 150, cy: 112, rx: 14, ry: 3.6 };

const RING_LOOK =
  "origin-center transform-fill animate-pond-ring fill-none stroke-water motion-reduce:hidden";

export function Pond({ still = false }: { readonly still?: boolean }): ReactNode {
  const water = useId();
  return (
    <svg
      data-pond
      aria-hidden="true"
      viewBox="0 0 220 140"
      className="h-auto w-[220px] max-w-full shrink-0 overflow-visible"
    >
      <defs>
        <linearGradient id={water} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" className="[stop-color:var(--theme-water)] [stop-opacity:0.28]" />
          <stop offset="1" className="[stop-color:var(--theme-water-deep)] [stop-opacity:0.08]" />
        </linearGradient>
      </defs>
      <ellipse cx="110" cy="118" rx="106" ry="22" fill={`url(#${water})`} />
      {still ? (
        <ellipse {...RING} className="fill-none stroke-water" strokeWidth={1.5} />
      ) : (
        <>
          <ellipse {...RING} className={RING_LOOK} strokeWidth={1.5} />
          <ellipse {...RING} className={`${RING_LOOK} [animation-delay:1.5s]`} strokeWidth={1.5} />
        </>
      )}
      <g className="fill-none stroke-reed" strokeWidth={3} strokeLinecap="round">
        <path d="M24 120 C22 98 26 82 20 62" />
        <path d="M33 122 C35 102 31 92 37 76" />
        <path d="M196 118 C198 100 194 88 200 72" />
      </g>
      <g transform="translate(62 22)">
        <Bird size={88} blinks={!still} />
      </g>
    </svg>
  );
}
