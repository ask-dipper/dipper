import { parseAccess, teamsOf, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { personOf } from "../commands/person.ts";
import { CommandError } from "../errors.ts";
import { personal, audienceText, type Audience } from "./share-schema.ts";
import type { LibraryFilter } from "./schema.ts";
import type { Retained } from "../notes/schema.ts";
interface Shared {
  owner: string;
  audience: Audience;
}

/** Scopes are for data, never teams. Don't reveal the directory to a viewer. */
export function included(person: Person, audience: Audience): boolean {
  if (person.support) {
    return false;
  }
  return (
    audience.workspace ||
    audience.people.includes(person.email.toLowerCase()) ||
    teamsOf(person).some((team) => audience.groups.includes(team))
  );
}
export function canRead(ctx: Pick<Context, "person">, row: Shared): boolean {
  return personOf(ctx) === row.owner || included(ctx.person, row.audience);
}
export function audienceFor(ctx: Context, row: Shared): string {
  if (row.owner === personOf(ctx) || row.audience.workspace) {
    return audienceText(row.audience);
  }
  return "Shared with you";
}
export function libraryOf(ctx: Context, row: Shared): LibraryFilter[] {
  const labels: LibraryFilter[] = personOf(ctx) === row.owner ? ["Mine"] : ["Shared with me"];
  if (row.audience.workspace) {
    labels.push("Workspace");
  }
  return labels;
}
export async function checkAudience(
  ctx: Context,
  input: Audience,
  allowWorkspace: boolean,
): Promise<Audience> {
  if (input.workspace && (!allowWorkspace || input.people.length + input.groups.length > 0)) {
    throw new CommandError(
      "invalid_input",
      "Choose people and groups or request workspace sharing separately.",
    );
  }
  const access = parseAccess(await readAccessFile(ctx.repoDir));
  const groups = new Set(access.groups.filter((g) => g.name !== "everyone").map((g) => g.name));
  const people = new Set(access.people.filter((p) => !p.support).map((p) => p.email.toLowerCase()));
  const normalized = [...new Set(input.people.map((p) => p.trim().toLowerCase()))];
  if (
    normalized.some((p) => !people.has(p) || p === personOf(ctx)) ||
    input.groups.some((g) => !groups.has(g))
  ) {
    throw new CommandError(
      "invalid_input",
      "Choose other people or sharing groups in this workspace.",
    );
  }
  return { ...input, people: normalized };
}
export async function keepReaders(ctx: Context, row: Shared): Promise<Omit<Retained, "home">> {
  const { owner, audience } = row;
  const { people } = parseAccess(await readAccessFile(ctx.repoDir));
  const readers = people.filter((p) => included(p, audience)).map((p) => p.email.toLowerCase());
  return {
    readers: [...new Set([owner, ...readers])],
    editors: [owner],
    private: personal(audience),
    audience: personal(audience) ? "Only you" : "Former readers",
    sharing: { owner, audience },
  };
}
