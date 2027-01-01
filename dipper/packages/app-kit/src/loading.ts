// Tells the page about an error thrown while the code's files load. The compiler's entry
// imports mount.tsx or mount-app.tsx, and so this, before any of them, and mount() never runs after such an error.
import { reportError } from "./frame.ts";
import { plainError } from "./plain-errors.ts";

const loading = new AbortController();

globalThis.addEventListener(
  "error",
  ({ error, message }) => {
    reportError(error instanceof Error ? plainError(error) : message);
  },
  { signal: loading.signal },
);

/** From here on, connect() listens. */
export function loaded(): void {
  loading.abort();
}
