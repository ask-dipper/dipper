// How a placeholder names the members it wants (concept/apps.md#sketches), before the model's own
// titles are read for it.

/** A member's name as a placeholder labels it, such as "Net revenue" for sales.net_revenue. */
export function memberLabel(member: string): string {
  const name = (member.split(".").at(-1) ?? member).replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}
