// Takes people and groups that are gone out of who may use each MCP server, so whoever has the
// address or the name next doesn't get what they had (concept/mcp-servers.md#who-may-use-one).
import { isMap, isScalar, isSeq, parseDocument } from "yaml";
import { personKey } from "../access/person.ts";
import { repoText, type RepoChange } from "../repo/files.ts";
import { printYaml } from "../repo/yaml-print.ts";
import { MCP_FILE } from "./file.ts";

interface Gone {
  /** Emails, in lowercase. */
  readonly people?: ReadonlySet<string>;
  readonly groups?: ReadonlySet<string>;
}

/** Drops the list's names that are gone, and says whether there were any. */
function dropFrom(list: unknown, isGone: (name: string) => boolean): boolean {
  if (!isSeq(list)) {
    return false;
  }
  const kept = list.items.filter((item) => !(isScalar(item) && isGone(String(item.value))));
  const dropped = kept.length < list.items.length;
  list.items = kept;
  return dropped;
}

/** The text of mcp.yaml without them. A server left with nobody is for developers and admins. */
export function withoutUsers(text: string, { people, groups }: Gone): string {
  const doc = parseDocument(text);
  // A file with a mistake in it can't be written back, and gives nobody a server meanwhile.
  if (doc.errors.length > 0 || !isMap(doc.contents)) {
    return text;
  }
  const dropped = doc.contents.items.flatMap(({ value: server }) =>
    isMap(server)
      ? [
          dropFrom(
            server.getIn(["users", "people"]),
            (name) => people?.has(personKey(name)) === true,
          ),
          dropFrom(server.getIn(["users", "groups"]), (name) => groups?.has(name) === true),
        ]
      : [],
  );
  return dropped.includes(true) ? printYaml(doc) : text;
}

/** mcp.yaml without them, or nothing when it names none of them. */
export async function clearMcpUsers(repoDir: string, gone: Gone): Promise<RepoChange[]> {
  const before = (await repoText(repoDir, MCP_FILE)) ?? "";
  const text = withoutUsers(before, gone);
  return text === before ? [] : [{ file: MCP_FILE, text }];
}
