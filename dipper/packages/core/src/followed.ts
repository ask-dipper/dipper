// Reads a run a command started through the registry, as the person, for the chat, which follows it
// in the server's own process (following.ts).
import type { Context } from "./command.ts";
import { resultOf } from "./kernel/command.ts";
import { runCommand } from "./registry.ts";
import { followedThrough, type Followed, type FollowedNow } from "./loads/following.ts";

/** Reads how the run stands, as the person, through the registry. */
export async function followedNow(followed: Followed, context: Context): Promise<FollowedNow> {
  // Dipper polls on its own, not because the person made another call.
  const { usage: _usage, ...unrecorded } = context;
  return followedThrough(followed, async (name, input) =>
    resultOf(await runCommand(name, input, unrecorded)),
  );
}
