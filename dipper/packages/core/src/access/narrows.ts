// Whether a change to access.yaml only takes access away, so an audit outage must not stop it
// (concept/measurement.md#access-grants). It compares what everyone holds, not what was asked for:
// someone else's change can land first and turn a lower role into a higher one.
import { hasRole, type Access, type Person } from "./access.ts";

const within = (now: readonly string[] = [], was: readonly string[] = []): boolean =>
  now.every((name) => was.includes(name));

/** Whether the person holds nothing now that they didn't before. */
function personNarrows(was: Person, now: Person): boolean {
  return (
    hasRole(was, now.role) &&
    (was.admin || !now.admin) &&
    was.support === now.support &&
    within(now.groups, was.groups) &&
    within(now.scopes, was.scopes) &&
    within(now.ownScopes, was.ownScopes)
  );
}

/**
 * Whether the person looks after a routine the workspace owns: an admin or a developer who holds at
 * least its access (concept/routines.md#a-routine-the-workspace-owns). Nobody reads or gives through
 * a routine more than they have.
 */
export const manages = (person: Person, routine: Person): boolean =>
  person.routine === undefined &&
  !person.support &&
  (person.admin || hasRole(person, "developer")) &&
  hasRole(person, routine.role) &&
  within(routine.groups, person.groups) &&
  within(routine.scopes, person.scopes);

export function narrows(before: Access, after: Access): boolean {
  return (
    after.people.every((now) => {
      const was = before.people.find(({ email }) => email === now.email);
      return was !== undefined && personNarrows(was, now);
    }) &&
    after.routines.every((now) => {
      const was = before.routines.find(({ email }) => email === now.email);
      return was !== undefined && personNarrows(was, now);
    }) &&
    after.groups.every((now) => {
      const was = before.groups.find(({ name }) => name === now.name);
      return was !== undefined && within(now.scopes, was.scopes);
    })
  );
}
