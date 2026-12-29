// The workspace's own developers, who can add data it is missing. The support account isn't one of
// the team (concept/access.md#roles).
import { parseAccess } from "./access.ts";
import { readAccessFile } from "./file.ts";
import { personKey } from "./person.ts";

/** Each developer access.yaml lists, as personKey. */
export async function developersIn(repoDir: string): Promise<string[]> {
  const { people } = parseAccess(await readAccessFile(repoDir));
  return people
    .filter(({ role, support }) => role === "developer" && !support)
    .map(({ email }) => personKey(email));
}
