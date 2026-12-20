// Census internal points only, never order coordinates or customer addresses.
import type { Shape } from "./metro-data.ts";
import places0 from "./us-places-0.svg?raw";
import places1 from "./us-places-1.svg?raw";
import places2 from "./us-places-2.svg?raw";
import places3 from "./us-places-3.svg?raw";
import places4 from "./us-places-4.svg?raw";

export const places = new Map<string, Shape>();
for (const art of [places0, places1, places2, places3, places4]) {
  for (const [, code, title, x, y] of art.matchAll(
    /<circle id="p(\d+)" aria-label="([^"]+)" cx="(-?\d+)" cy="(-?\d+)" r="4"\/>/g,
  )) {
    if (code !== undefined && title !== undefined && x !== undefined && y !== undefined) {
      const full = title.replaceAll("&#x27;", "'").replaceAll("&amp;", "&");
      places.set(code, { full, name: full, path: `M${x},${y}m-4,0a4,4 0 1,0 8,0a4,4 0 1,0 -8,0` });
    }
  }
}
