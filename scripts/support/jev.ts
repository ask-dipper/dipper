// An explicit Mac install reads only this owner's separate Jev settings. Never inherit
// workspace credentials, put the key in the browser or export it to a child process.
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { parseEnv } from "node:util";
import { decisionSettings, typesafeDecider, type Decider } from "@dipper/core";

export async function localDiscovery(path: string): Promise<Decider> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (
      !info.isFile() ||
      info.uid !== process.getuid?.() ||
      info.nlink !== 1 ||
      (info.mode & 0o077) !== 0
    ) {
      throw new Error("Jev settings must be a private file owned by this Mac account.");
    }
    const { decisions } = decisionSettings(parseEnv(await file.readFile("utf8")));
    if (decisions?.discovery !== true) {
      throw new Error("Enable Jev discovery and configure a TypeSafe key for this Mac.");
    }
    return typesafeDecider(decisions, { timeoutMs: 1000 });
  } finally {
    await file.close();
  }
}
