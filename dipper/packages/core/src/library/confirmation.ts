// A suggestion, a scheduled run or a previous approval cannot consent to these changes.
const personal = [
  // Workspace-wide settings and operations that can start builds or send email.
  // Inbox writes have their own explicit recipient and approval rules.
  "inbox.add",
  "inbox.send",
  "inbox.answer",
  "inbox.discuss",
  "inbox.grant",
  "inbox.revoke",
  "inbox.remove",
  "inbox.mark",
  "alert.run",
  "schedule.run",
  "stack.migrate",
  "settings.set",
  "theme.palette.set",
  "source.set",
  "source.table.set",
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
