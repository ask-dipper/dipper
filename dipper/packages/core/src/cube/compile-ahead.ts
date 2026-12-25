// Has Cube compile a model that just changed before anyone asks it something. Cube compiles a
// changed model on the next request that names it, which takes a second or more, and that request
// and all behind it wait.
import type { Context } from "../command.ts";
import { loadMeta, type CubeConnection } from "./client.ts";

/**
 * Asks for the member list of no groups, the least Cube compiles a model to answer, and waits for
 * nothing: a model Cube can't compile says so to the request that needs it. Only the web server
 * asks, since any other process ends with its command.
 */
export async function compileAhead(
  { served }: Pick<Context, "served">,
  { metas: _, ...cube }: CubeConnection,
): Promise<void> {
  if (served === true) {
    await loadMeta(cube, []).catch(() => undefined);
  }
}
