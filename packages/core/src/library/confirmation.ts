// A suggestion, a scheduled run or a previous approval cannot consent to these changes.
const personal = [
  "working.save",
  "working.edit",
  "working.remove",
  "skill.create",
  "skill.copy",
  "skill.share",
  "skill.edit",
  "skill.switch",
  "skill.request",
  "skill.withdraw",
  "skill.review",
  "skill.delete",
  "note.wording",
  "note.review",
  "note.check",
  "suggestion.approve",
  "suggestion.dismiss",
  "note.link",
  "app.remove",
  "app.custom.pref.set",
  "app.custom.action.run",
  "app.table.insert",
  "app.table.update",
  "app.table.delete",
  "note.save",
  "note.verify",
  "note.dispute",
  "note.remove",
];

/** Neither chat auto-approval nor a routine grant can replace the person. */
export function directConfirmation<const T>(never: T): Record<string, T> {
  return Object.fromEntries(personal.map((name) => [name, never]));
}
