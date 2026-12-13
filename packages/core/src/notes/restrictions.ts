import { hasRole, policyNamesOf, type Person } from "../access/access.ts";
import { canEdit, canSee, type Shared } from "../apps/permissions.ts";
import { managesSkills } from "../skills/inspect.ts";
import { canRun } from "../skills/repo.ts";
import type { Retained } from "./schema.ts";

type AppAccess = NonNullable<Retained["app"]>;

export function meetsRequirements(person: Person, requires: readonly string[] = []): boolean {
  const policies = policyNamesOf(person);
  return requires.every((name) => policies.includes(name));
}

export function appAccess(app: Shared): AppAccess {
  return {
    workspace: app.access?.visibility === "workspace",
    groups: app.access?.groups ?? [],
    locked: app.locked ?? false,
    ...(app.owner === undefined ? {} : { owner: app.owner }),
  };
}

function shared(app: AppAccess): Shared {
  return {
    ...(app.owner === undefined ? {} : { owner: app.owner }),
    locked: app.locked,
    access: { visibility: app.workspace ? "workspace" : "restricted", groups: app.groups },
  };
}

// Re-evaluate the former home's rules with today's person. A new object at the
// same path cannot broaden a surviving decision's audience or editing rights.
export function originalRights(
  person: Person,
  rule: Pick<Retained, "app" | "tabs" | "skill">,
): { read: boolean; edit: boolean } {
  if (rule.app) {
    const app = shared(rule.app);
    return { read: canSee(app, person), edit: canEdit(app, person) };
  }
  if (rule.tabs) {
    const read = rule.tabs.some((tab) => canSee(shared(tab), person));
    return { read, edit: hasRole(person, "editor") };
  }
  if (rule.skill) {
    const edit = managesSkills({ person });
    const read = (!rule.skill.managerOnly || edit) && canRun(rule.skill, person);
    return { read, edit };
  }
  return { read: true, edit: true };
}
