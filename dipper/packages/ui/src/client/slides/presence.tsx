// Who else has the deck open (concept/slides.md#comments-and-collaboration): their initials on the
// toolbar and on the slide each is looking at, and a frame around what each has selected.
import type { ReactNode } from "react";
import type { DeckVisitor, Slide } from "@dipper/core/browser";
import { Avatar } from "../components/avatar.tsx";
import { nameOf } from "../data/person.ts";

/** How many people show before the rest are counted. */
const SHOWN = 4;
const COLORS = 8;

/** A person's own color, the same on every page that shows them. */
function colorOf(email: string): string {
  let sum = 0;
  for (const letter of email.toLowerCase()) {
    sum = (sum * 31 + (letter.codePointAt(0) ?? 0)) % 9973;
  }
  return `var(--theme-series-${String((sum % COLORS) + 1)})`;
}

const labelOf = (email: string): string => nameOf(undefined, email) ?? email;

/** The people's initials in a row, each ringed in their color. */
export function VisitorStack({
  visitors,
  size,
  onPick,
}: {
  readonly visitors: readonly DeckVisitor[];
  readonly size: number;
  /** Goes to where the person is. */
  readonly onPick?: ((visitor: DeckVisitor) => void) | undefined;
}): ReactNode {
  const rest = visitors.length - SHOWN;
  return (
    <div className="flex items-center gap-1">
      {visitors.slice(0, SHOWN).map((visitor) => {
        const { email } = visitor;
        const face = (
          <span
            title={email}
            className="inline-flex rounded-full bg-card"
            style={{ boxShadow: `0 0 0 2px ${colorOf(email)}` }}
          >
            <Avatar email={email} size={size} />
          </span>
        );
        return onPick === undefined ? (
          <span key={email} role="img" aria-label={`${labelOf(email)} is on this slide`}>
            {face}
          </span>
        ) : (
          <button
            key={email}
            type="button"
            aria-label={`Go to the slide ${labelOf(email)} is on`}
            className="rounded-full p-1"
            onClick={() => {
              onPick(visitor);
            }}
          >
            {face}
          </button>
        );
      })}
      {rest > 0 ? <span className="text-caption text-fg-2">+{String(rest)}</span> : null}
    </div>
  );
}

/** A frame, with a name, around what each person on the slide has selected. */
export function VisitorFrames({
  slide,
  visitors,
}: {
  readonly slide: Slide;
  readonly visitors: readonly DeckVisitor[];
}): ReactNode {
  return visitors.map(({ email, slide: on, element }) => {
    const at = on === slide.id ? slide.elements.find((each) => each.id === element)?.at : undefined;
    const color = colorOf(email);
    return at === undefined ? null : (
      <div
        key={email}
        className="pointer-events-none absolute rounded-md border-4"
        style={{
          left: at.x,
          top: at.y,
          width: at.w,
          height: at.h,
          borderColor: color,
          zIndex: 940,
        }}
      >
        <span
          className="absolute -top-9 -left-1 rounded-md bg-card px-2 text-title font-medium text-foreground"
          style={{ boxShadow: `0 0 0 2px ${color}` }}
        >
          {labelOf(email)}
        </span>
      </div>
    );
  });
}
