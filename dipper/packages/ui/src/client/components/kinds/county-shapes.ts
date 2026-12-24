import { states, type Shape } from "./metro-data.ts";
import counties0 from "./us-counties-0.svg?raw";
import counties1 from "./us-counties-1.svg?raw";
import counties2 from "./us-counties-2.svg?raw";
import counties3 from "./us-counties-3.svg?raw";
import counties4 from "./us-counties-4.svg?raw";
import counties5 from "./us-counties-5.svg?raw";

export const nationalCounties = new Map<string, Shape>();
export const counties = new Map<string, Shape>();
const abbreviations = new Map([...states].map(([code, state]) => [state.fips, code]));
for (const art of [counties0, counties1, counties2, counties3, counties4, counties5]) {
  const transforms = new Map<string, string>();
  for (const [, fips, transform] of art.matchAll(/<g id="s(\d+)" transform="([^"]+)">/g)) {
    if (fips !== undefined && transform !== undefined) {
      transforms.set(fips, transform);
    }
  }
  for (const [, code, title, path] of art.matchAll(
    /<path id="c(\d+)" aria-label="([^"]+)" d="([^"]+)"\/>/g,
  )) {
    if (code !== undefined && title !== undefined && path !== undefined) {
      const name = title.replaceAll("&#x27;", "'");
      const state = abbreviations.get(code.slice(0, 2));
      if (state === undefined) {
        throw new Error(`Missing state for ${code}`);
      }
      const full = `${name}, ${state}`;
      const transform = transforms.get(code.slice(0, 2));
      if (transform === undefined) {
        throw new Error(`Missing viewport for ${code}`);
      }
      nationalCounties.set(code, { name: full, full, path, transform });
      counties.set(code, { name, full, path });
    }
  }
}
