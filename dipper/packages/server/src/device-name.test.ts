import { expect, it } from "bun:test";
import { deviceOf } from "./device-name.ts";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

it.each([
  [`${MAC} Chrome/143.0.0.0 Safari/537.36`, "browser", "Chrome on macOS"],
  [`${MAC} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, "browser", "Edge on macOS"],
  [`${MAC} Version/26.0 Safari/605.1.15`, "browser", "Safari on macOS"],
  ["Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Firefox/145.0", "browser", "Firefox on Linux"],
  ["dipper-cli/8.2.0 (sams-laptop)", "cli", "Dipper CLI on sams-laptop"],
  ["dipper-cli/8.2.0", "cli", "Dipper CLI"],
  [null, "browser", "Unknown browser"],
  ["", "browser", "Unknown browser"],
] as const)("names the device behind %p", (userAgent, kind, device) => {
  expect(deviceOf(userAgent)).toEqual({ kind, device });
});
