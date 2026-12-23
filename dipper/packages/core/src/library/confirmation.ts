// A suggestion, a scheduled run or a previous approval cannot consent to these changes.
const personal = [
  "skill.create",
  "skill.copy",
  "skill.share",
  "skill.edit",
  "skill.switch",
  "skill.request",
  "skill.withdraw",
  "skill.review",
  "skill.delete",
  "app.remove",
  "app.custom.pref.set",
  "app.custom.action.run",
  "app.table.insert",
  "app.table.update",
  "app.table.delete",
];

/** Neither chat auto-approval nor a routine grant can replace the person. */
export function directConfirmation<const T>(never: T): Record<string, T> {
  return Object.fromEntries(personal.map((name) => [name, never]));
}
