import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { expect, it } from "bun:test";
import { NODE } from "../../../scripts/test/node.ts";

it("a developer's server stops while a page is open", () => {
  // Bun has its own HTTP server and sockets, so this runs in Node, as the web server does.
  const check = fileURLToPath(new URL("../test/dev-shutdown.ts", import.meta.url));
  expect(() => execFileSync(NODE, [check], { stdio: "pipe", timeout: 25_000 })).not.toThrow();
}, 30_000);
