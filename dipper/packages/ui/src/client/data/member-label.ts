// How a member is named where the model's own title for it isn't at hand: a placeholder's labels
// (concept/apps.md#sketches), and a card's filter connections.

/** A member's name in words, such as "Net revenue" for sales.net_revenue. */
export function memberLabel(member: string): string {
  const name = (member.split(".").at(-1) ?? member).replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}
