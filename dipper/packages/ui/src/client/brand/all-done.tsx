// The picture for when everything is done: a big happy bird with confetti around it, and a check in
// a bright green circle. It is decoration beside the words under it, so a screen reader skips it.
import type { ReactNode } from "react";
import { cn } from "../../vendor/shadcn/utils.ts";
import { Bird } from "./bird.tsx";

const CONFETTI = [
  { at: "translate(30 30) rotate(20)", look: "fill-water" },
  { at: "translate(62 8) rotate(-25)", look: "fill-cheer" },
  { at: "translate(134 10) rotate(35)", look: "fill-look-honey" },
  { at: "translate(172 26) rotate(-15)", look: "fill-water" },
  { at: "translate(18 74) rotate(-40)", look: "fill-look-honey" },
  { at: "translate(188 92) rotate(50)", look: "fill-look-lavender" },
  { at: "translate(34 116) rotate(15)", look: "fill-look-lavender" },
] as const;

export function AllDone({ className }: { readonly className?: string }): ReactNode {
  return (
    <svg aria-hidden="true" viewBox="0 0 200 160" className={cn("shrink-0", className)}>
      {CONFETTI.map(({ at, look }) => (
        <rect
          key={at}
          x="-5"
          y="-3"
          width="10"
          height="6"
          rx="1.5"
          transform={at}
          className={look}
        />
      ))}
      <g transform="translate(26 0) rotate(-14 65.1 77.5)">
        <Bird size={155} happy />
      </g>
      <circle cx="150" cy="128" r="24" className="fill-cheer stroke-card" strokeWidth={5} />
      <path
        d="M139 129 L147 137 L162 120"
        className="fill-none stroke-cheer-mark"
        strokeWidth={6}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
