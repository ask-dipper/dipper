// The wallpapers. The hills nod to a famous desktop, drawn flat in Dipper’s own colors.
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import "../../brand/home-sky.css";
import { LANDSCAPES } from "./landscapes.tsx";
import "./home.css";

export type Scene = keyof typeof LANDSCAPES | "sky";

export const SCENES: readonly { readonly id: Scene; readonly title: string }[] = [
  { id: "hills", title: "Rolling hills" },
  { id: "pond", title: "Pond" },
  { id: "mountains", title: "Mountains" },
  { id: "forest", title: "Pine forest" },
  { id: "dunes", title: "Desert dunes" },
  { id: "seaside", title: "Seaside" },
  { id: "snow", title: "Snowy hills" },
  { id: "city", title: "City skyline" },
  { id: "sky", title: "Plain sky" },
];

export type Sky = "morning" | "noon" | "dusk";

/** The sky follows the viewer’s clock, independently of the workspace’s calendar. */
export function skyAt(now: Date): Sky {
  const hour = now.getHours();
  return hour < 5 || hour >= 17 ? "dusk" : hour < 12 ? "morning" : "noon";
}

/** Where the sun stands on the picture. In dark mode it is the moon. */
const SUN: Readonly<Record<Sky, readonly [x: number, y: number]>> = {
  morning: [470, 470],
  noon: [560, 170],
  dusk: [640, 565],
};

const FILL = (name: string) => ({ fill: `var(--theme-desk-${name})` });

function Picture({
  scene,
  sky,
}: {
  readonly scene: keyof typeof LANDSCAPES;
  readonly sky: Sky | undefined;
}): ReactNode {
  const Landscape = LANDSCAPES[scene];
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 1600 900"
      preserveAspectRatio="xMidYMax slice"
      className="absolute inset-0 size-full"
    >
      <rect
        width="1600"
        height="900"
        style={sky === undefined ? FILL("sky") : { fill: "var(--theme-home-sky)" }}
      />
      {sky === undefined ? null : (
        <circle
          r="62"
          className="desk-sun"
          style={{
            fill: "var(--theme-home-horizon)",
            transform: `translate(${String(SUN[sky][0])}px, ${String(SUN[sky][1])}px)`,
          }}
        />
      )}
      <Landscape />
    </svg>
  );
}

interface WallpaperProps {
  readonly scene: Scene;
  /** The time of day the picture shows. Left out, it has no sun. */
  readonly sky?: Sky | undefined;
  readonly className?: string | undefined;
  readonly children?: ReactNode;
}

/** A page-wide picture with the desk on it. */
export function Wallpaper({ scene, sky, className, children }: WallpaperProps): ReactNode {
  return (
    <div
      data-desk-scene={scene}
      data-sky={sky}
      className={cn("relative isolate flex flex-col select-none", className)}
    >
      <div aria-hidden="true" className="absolute inset-0 -z-10 flex overflow-hidden">
        {scene === "sky" ? (
          <div className="home-sky flex-1" data-sky={sky} />
        ) : (
          <Picture scene={scene} sky={sky} />
        )}
      </div>
      {children}
    </div>
  );
}

/** Small pictures of each wallpaper to pick from. */
export function ScenePicker({
  scene,
  onPick,
}: {
  readonly scene: Scene;
  readonly onPick: (scene: Scene) => void;
}): ReactNode {
  return (
    <div role="radiogroup" aria-label="Wallpaper" className="grid grid-cols-3 gap-2">
      {SCENES.map(({ id, title }) => (
        <button
          key={id}
          type="button"
          role="radio"
          aria-checked={id === scene}
          onClick={() => {
            onPick(id);
          }}
          className="group flex flex-col gap-1 rounded-control p-1 text-caption text-fg-2 hover:bg-hover aria-checked:bg-selected aria-checked:text-foreground"
        >
          <Wallpaper
            scene={id}
            sky={id === "sky" ? "noon" : undefined}
            className="h-14 w-full overflow-hidden rounded-chip"
          />
          {title}
        </button>
      ))}
    </div>
  );
}
