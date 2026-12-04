import { cn } from "@/lib/utils";

export type BirdPose = "rest" | "dipping" | "drinking";

type BirdProps = {
  /** Rendered size in px. 32 in the top bar, 48 as the chat avatar, 16 as the tab icon. */
  size?: number;
  /** rest: still. dipping: the thinking animation. drinking: still, tipped forward. */
  pose?: BirdPose;
  /** Accessible name; omit when the bird is decoration next to text that says the same. */
  title?: string;
  className?: string;
};

/**
 * Dipper's mark: plain geometry, all one brand color (bird/bird.svg); the working ripple is water blue.
 * A head circle, a wide beak triangle overlapping it, a white eye centered in the head,
 * and a pupil centered in the eye. The dip turns the whole mark on the head's center,
 * and a ripple spreads where the beak touches down.
 */
export function Bird({ size = 32, pose = "rest", title, className }: BirdProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 100 100"
      role={title ? "img" : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
      className={cn("shrink-0 overflow-visible", className)}
    >
      {pose === "dipping" && (
        <ellipse
          className="bird-ripple"
          cx="71"
          cy="94"
          rx="30"
          ry="8"
          fill="none"
          stroke="var(--water)"
          strokeWidth="5"
          aria-hidden
        />
      )}
      <g
        className={cn(pose === "dipping" && "bird-dip", pose === "drinking" && "bird-drink")}
        style={{ transformOrigin: "42px 50px", transformBox: "view-box" }}
      >
        <polygon points="54,28 92,50 54,72" fill="var(--brand)" />
        <circle cx="42" cy="50" r="32" fill="var(--brand)" />
        <circle cx="42" cy="50" r="11.5" fill="#ffffff" />
        <circle cx="42" cy="50" r="5.2" fill="#16181d" />
      </g>
    </svg>
  );
}
