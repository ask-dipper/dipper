import { parseAccess, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { personOf } from "../access/person.ts";
import { CommandError } from "../errors.ts";
import { audienceText, type Audience } from "./share-schema.ts";
interface Shared {
  owner: string;
  audience: Audience;
}

/** Scopes are for data, never teams. Don't reveal the directory to a viewer. */
function included(person: Person, audience: Audience): boolean {
  if (person.support) {
    return false;
  }
  return (
    audience.workspace ||
    audience.people.includes(person.email.toLowerCase()) ||
    person.groups.some((team) => audience.groups.includes(team))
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
export async function checkAudience(ctx: Context, input: Audience): Promise<Audience> {
  if (input.workspace) {
    throw new CommandError(
      "invalid_input",
      "Choose people and groups. To offer it to the whole workspace, ask an admin or developer to publish it with inbox.request.",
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
