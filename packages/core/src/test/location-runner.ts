import type { Load } from "../loads/runner.ts";
import type { SourcesSetUp } from "./sources.ts";

/** Only the owner publishes the target's current configuration. A later code location
 * fails on its first reload, after the target has changed, forcing recovery. */
export function locationRunner(
  runner: SourcesSetUp["loads"],
  jobs: { sibling: Load; target: Load },
  configured: () => Promise<boolean>,
  initial: boolean,
): () => boolean {
  let present = initial,
    reject = true;
  const listed = (): Load[] => [jobs.sibling, ...(present ? [jobs.target] : [])];
  runner.locations.mockResolvedValue(["sibling", "owner", "last"]);
  runner.list.mockImplementation(async () => Promise.resolve(listed()));
  runner.reload.mockImplementation(async ({ location, settled }) => {
    if (location === "owner") {
      present = await configured();
    }
    if (location === "last" && reject) {
      reject = false;
      return { ok: false, reason: "Code location failed to load" };
    }
    return settled(listed()) ? { ok: true } : { ok: false, reason: "Target jobs have not settled" };
  });
  return () => present;
}
