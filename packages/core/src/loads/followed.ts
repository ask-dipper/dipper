// Reads a run a command started through the registry, as the person, for the chat, which follows it
// in the server's own process (following.ts).
import { resultOf, type Context } from "../command.ts";
import { runCommand } from "../registry.ts";
import { followedThrough, type Followed, type FollowedNow } from "./following.ts";

/** Reads how the run stands, as the person, through the registry. */
export async function followedNow(followed: Followed, context: Context): Promise<FollowedNow> {
  return followedThrough(followed, async (name, input) =>
    resultOf(await runCommand(name, input, context)),
  );
}
