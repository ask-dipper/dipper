// What Dipper remembers about the person, for the chat's prompt
// (concept/business-context.md#personal-preferences).
import { workspaceActor } from "../access/subjects.ts";
import type { Context } from "../command.ts";
import { CommandError } from "../errors.ts";
import type { MemorySnapshot } from "./store.ts";

export interface Remembered extends MemorySnapshot {
  readonly enabled: boolean;
}

/** Undefined where nothing can be kept, such as without sign-in. */
export async function rememberedOf(context: Context): Promise<Remembered | undefined> {
  const { memory, discovery, person: caller } = context;
  // A routine the workspace owns has no preferences, and reads nobody's.
  if (memory === undefined || discovery === undefined || caller.routine !== undefined) {
    return undefined;
  }
  try {
    const { workspace, person } = await workspaceActor(context, "using personal memory");
    const [{ memoryEnabled }, snapshot] = await Promise.all([
      discovery.consent(workspace, person),
      memory.list(workspace, person),
    ]);
    return { enabled: memoryEnabled, ...snapshot };
  } catch (error) {
    if (error instanceof CommandError) {
      return undefined;
    }
    throw error;
  }
}
