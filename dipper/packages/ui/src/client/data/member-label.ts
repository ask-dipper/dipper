/** A member's name in words, such as "Net revenue" for sales.net_revenue. */
export function memberLabel(member: string): string {
  const name = (member.split(".").at(-1) ?? member).replaceAll("_", " ");
  return name.charAt(0).toUpperCase() + name.slice(1);
}
