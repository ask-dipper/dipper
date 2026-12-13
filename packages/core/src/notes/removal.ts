import { parseAccess, hasRole, type Person } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { seen } from "../hubs/files.ts";
import type { Hub } from "../hubs/schema.ts";
import { canRun } from "../skills/repo.ts";
import { checkSkill } from "../skills/file.ts";
import { removeHomes } from "./lifecycle.ts";
import { notes } from "./records.ts";

interface Scope {
  home: string;
  title: string;
  allowed: (person: Person) => Promise<boolean>;
  edit: (person: Person) => boolean;
}
export type AfterRemoval = () => void;
async function prepare(ctx: Context, scope: Scope): Promise<AfterRemoval> {
  const { home } = scope;
  const people = notes
    .list(ctx)
    .some((n) => n.current.home === home || n.history.some((r) => r.home === home))
    ? parseAccess(await readAccessFile(ctx.repoDir)).people
    : [];
  const audience = await Promise.all(
    people.map(async (person) => ((await scope.allowed(person)) ? [person] : [])),
  );
  const readers = audience.flat();
  const email = (p: Person) => p.email.toLowerCase();
  return () => {
    removeHomes(ctx, [home], {
      readers: readers.map(email),
      editors: readers.filter(scope.edit).map(email),
      audience: `Former readers of ${scope.title}`,
    });
  };
}
export async function removingHub(ctx: Context, hub: Hub): Promise<AfterRemoval> {
  return prepare(ctx, {
    home: `hub:${hub.id}`,
    title: hub.title,
    allowed: async (person) => seen({ ...ctx, person }, hub),
    edit: (person) => hasRole(person, "editor"),
  });
}
export async function removingSkill(
  ctx: Context,
  name: string,
  text: string,
): Promise<AfterRemoval> {
  const { skill } = checkSkill(name, text);
  return prepare(ctx, {
    home: `skill:${name}`,
    title: name,
    allowed: async (person) => Promise.resolve(skill !== undefined && canRun(skill, person)),
    edit: (person) => person.admin || person.role === "developer",
  });
}
