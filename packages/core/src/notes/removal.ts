import { parseAccess } from "../access/access.ts";
import { readAccessFile } from "../access/file.ts";
import type { Context } from "../command.ts";
import { readTabApps } from "../hubs/tabs.ts";
import type { Hub } from "../hubs/schema.ts";
import { checkSkill } from "../skills/file.ts";
import { appAccess, originalRights } from "./restrictions.ts";
import type { Retained } from "./schema.ts";
import { removeHomes } from "./lifecycle.ts";
import { notes } from "./records.ts";

export type AfterRemoval = () => void;
async function prepare(
  ctx: Context,
  home: string,
  title: string,
  rule: Pick<Retained, "tabs" | "skill">,
): Promise<AfterRemoval> {
  const people = notes
    .list(ctx)
    .some((n) => n.current.home === home || n.history.some((r) => r.home === home))
    ? parseAccess(await readAccessFile(ctx.repoDir)).people
    : [];
  const readers: string[] = [];
  const editors: string[] = [];
  for (const person of people) {
    const { read, edit } = originalRights(person, rule);
    if (read) {
      const email = person.email.toLowerCase();
      readers.push(email);
      if (edit) {
        editors.push(email);
      }
    }
  }
  return () => {
    removeHomes(ctx, [home], {
      ...rule,
      readers,
      editors,
      audience: `Former readers of ${title}`,
    });
  };
}
export async function removingHub(ctx: Context, hub: Hub): Promise<AfterRemoval> {
  const tabs = (await readTabApps(ctx, hub)).flatMap((checked) =>
    checked?.ok === true && checked.app.archived === undefined ? [appAccess(checked.app)] : [],
  );
  return prepare(ctx, `hub:${hub.id}`, hub.title, { tabs });
}
export async function removingSkill(
  ctx: Context,
  name: string,
  text: string,
): Promise<AfterRemoval> {
  const { skill } = checkSkill(name, text);
  const groups = !skill ? [] : skill.groups;
  return prepare(ctx, `skill:${name}`, name, {
    skill: {
      managerOnly: skill?.disabled === true,
      ...(groups === undefined ? {} : { groups: [...groups] }),
    },
  });
}
