// What a browser's User-Agent says it is, in words a person knows their devices by. Anyone can send
// any User-Agent, so this only helps someone tell their own sign-ins apart. It decides nothing.

/** Later names also claim earlier ones: Edge says Chrome, and Chrome says Safari. */
const BROWSERS: readonly (readonly [RegExp, string])[] = [
  [/Edg(?:e|A|iOS)?\//u, "Edge"],
  [/OPR\//u, "Opera"],
  [/Firefox\/|FxiOS\//u, "Firefox"],
  [/Chrome\/|CriOS\//u, "Chrome"],
  [/Safari\//u, "Safari"],
];

const SYSTEMS: readonly (readonly [RegExp, string])[] = [
  [/iPhone/u, "iPhone"],
  [/iPad/u, "iPad"],
  [/Android/u, "Android"],
  [/Mac OS X|Macintosh/u, "macOS"],
  [/Windows/u, "Windows"],
  [/Linux/u, "Linux"],
];

const named = (names: typeof BROWSERS, text: string): string | undefined =>
  names.find(([pattern]) => pattern.test(text))?.[1];

/** The browser and system behind a User-Agent, such as Chrome on macOS. */
export function browserNamed(userAgent: string | null | undefined): string {
  const text = userAgent ?? "";
  const browser = named(BROWSERS, text) ?? "Unknown browser";
  const system = named(SYSTEMS, text);
  return system === undefined ? browser : `${browser} on ${system}`;
}
