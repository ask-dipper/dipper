// Unmounts what a component test rendered, after each test, so no test file does it itself.
// vitest.config.ts runs this before every test file; a Node test has no document and skips it.
import { afterEach } from "vitest";

if (typeof document !== "undefined") {
  const { cleanup } = await import("@testing-library/react");
  afterEach(cleanup);
}
