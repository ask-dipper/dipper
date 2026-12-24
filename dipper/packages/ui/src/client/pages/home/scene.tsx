// The wallpapers. The hills nod to a famous desktop, drawn flat in Dipper’s own colors.
import type { ReactNode } from "react";
import { cn } from "../../../vendor/shadcn/utils.ts";
import "../../brand/home-sky.css";
import "./home.css";

export type Scene = "hills" | "pond" | "sky";

export const SCENES: readonly { readonly id: Scene; readonly title: string }[] = [
  { id: "hills", title: "Rolling hills" },
  { id: "pond", title: "Pond" },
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

function Hills(): ReactNode {
  return (
    <>
      <path
        d="M0 620 C260 540 480 560 760 610 C1060 650 1320 560 1600 550 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 720 C240 660 520 560 820 560 C1120 560 1360 640 1600 690 V900 H0 Z"
        style={FILL("hill")}
      />
    </>
  );
}

/** The water has a bank all the way around, so it reads as a pond and not as more sky. */
function PondView(): ReactNode {
  return (
    <>
      <path
        d="M0 570 C280 500 520 530 800 570 C1080 600 1340 510 1600 520 V900 H0 Z"
        style={FILL("back")}
      />
      <path
        d="M0 640 C300 600 620 625 860 632 C1140 640 1380 605 1600 615 V900 H0 Z"
        style={FILL("hill")}
      />
      <path
        d="M130 768 C130 700 400 676 760 680 C1000 682 1090 664 1260 684 C1420 702 1490 730 1480 776 C1466 846 1140 872 800 872 C420 872 130 846 130 768 Z"
        style={FILL("water")}
      />
      <g
        fill="none"
        strokeWidth="5"
        strokeLinecap="round"
        style={{ stroke: "var(--theme-desk-ripple)" }}
      >
        <path d="M800 728 h120 M850 746 h44" />
        <path d="M1130 790 h150 M1180 808 h56" />
        <path d="M270 752 h84" />
      </g>
    </>
  );
}

/** Flat shapes, one solid color each. */
function Picture({
  scene,
  sky,
}: {
  readonly scene: "hills" | "pond";
  readonly sky: Sky | undefined;
}): ReactNode {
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
      {scene === "hills" ? <Hills /> : <PondView />}
    </svg>
  );
}

interface WallpaperProps {
  readonly scene: Scene;
  /** The time of day the picture shows. Left out, it has no sun. */
  readonly sky?: Sky | undefined;
  readonly className?: string | undefined;
  /** Marks the page itself, apart from the small pictures in its settings. */
  readonly "data-home-root"?: "";
  readonly children?: ReactNode;
}

/** A page-wide picture with the desk on it. */
export function Wallpaper({ scene, sky, className, children, ...root }: WallpaperProps): ReactNode {
  return (
    <div
      {...root}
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
          className="group flex flex-col gap-1 rounded-control p-1 text-[12.5px] text-fg-2 outline-none hover:bg-hover focus-visible:ring-[3px] focus-visible:ring-ring aria-checked:bg-selected aria-checked:text-foreground"
        >
          <Wallpaper scene={id} className="h-14 w-full overflow-hidden rounded-chip" />
          {title}
        </button>
      ))}
    </div>
  );
}
