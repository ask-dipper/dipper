import { expect, it } from "bun:test";
import { browserNamed } from "./device-name.ts";

const MAC =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko)";

it.each([
  [`${MAC} Chrome/143.0.0.0 Safari/537.36`, "Chrome on macOS"],
  [`${MAC} Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0`, "Edge on macOS"],
  [`${MAC} Version/26.0 Safari/605.1.15`, "Safari on macOS"],
  ["Mozilla/5.0 (X11; Linux x86_64; rv:145.0) Firefox/145.0", "Firefox on Linux"],
  [null, "Unknown browser"],
  ["", "Unknown browser"],
])("names the device behind %p", (userAgent, device) => {
  expect(browserNamed(userAgent)).toBe(device);
});
