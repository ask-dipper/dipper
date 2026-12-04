// A person's avatar, in the top bar (shell/avatar-menu.tsx) and on Profile: their picture from
// Google when they have one, else their initials on a tint. A picture that doesn't load shows the
// initials.
import { useState, type ReactNode } from "react";

const WORD_BREAK = /[^\p{L}\p{N}]+/u;

/**
 * Up to two letters: from the name when there is one ("Sam Lee" is "SL"), else from the email
 * before the @ ("sam.lee@acme.com" is "SL").
 */
export function initialsOf(email: string | null, name?: string): string {
  const source = name === undefined || name.trim() === "" ? email?.split("@")[0] : name;
  const words = (source ?? "").split(WORD_BREAK);
  const letters = words.flatMap((word) => Array.from(word).slice(0, 1));
  return letters.slice(0, 2).join("").toUpperCase();
}

interface AvatarProps {
  readonly email: string | null;
  readonly name?: string | undefined;
  /** The picture's address. */
  readonly image?: string | undefined;
  /** Its width and height in pixels. */
  readonly size: number;
  /** Who the picture shows, for a screen reader. Leave it out where what holds it is named. */
  readonly label?: string;
}

export function Avatar({ email, name, image, size, label = "" }: AvatarProps): ReactNode {
  const box = { width: size, height: size };
  const [broken, setBroken] = useState<string>();
  if (image !== undefined && image !== broken) {
    return (
      <img
        src={image}
        alt={label}
        width={size}
        height={size}
        referrerPolicy="no-referrer"
        onError={() => {
          setBroken(image);
        }}
        className="shrink-0 rounded-full bg-sunken object-cover"
        style={box}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className="inline-flex shrink-0 items-center justify-center rounded-full bg-[color-mix(in_srgb,var(--theme-series-4)_22%,var(--theme-card))] font-semibold text-foreground"
      style={{ ...box, fontSize: Math.round(size * 0.36) }}
    >
      {initialsOf(email, name)}
    </span>
  );
}
