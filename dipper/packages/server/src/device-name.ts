// What a sign-in's User-Agent says it is, in words a person knows their devices by. Anyone can send
// any User-Agent, so this only helps someone tell their own sign-ins apart. It decides nothing.
import type { StoredSession } from "@dipper/core";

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

/** The CLI signs in as `dipper-cli/<version>`, then the computer's name in parentheses, if any. */
const CLI = /^dipper-cli\/\S+(?: \(([^)]{1,80})\))?/u;

/** Whether a browser or the CLI signed in, and on what. */
export function deviceOf(
  userAgent: string | null | undefined,
): Pick<StoredSession, "kind" | "device"> {
  const text = userAgent ?? "";
  const cli = CLI.exec(text);
  if (cli !== null) {
    return { kind: "cli", device: cli[1] === undefined ? "Dipper CLI" : `Dipper CLI on ${cli[1]}` };
  }
  const browser = named(BROWSERS, text) ?? "Unknown browser";
  const system = named(SYSTEMS, text);
  return { kind: "browser", device: system === undefined ? browser : `${browser} on ${system}` };
}
