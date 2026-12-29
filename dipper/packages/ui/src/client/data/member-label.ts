import { nameInWords } from "@dipper/core/browser";

/** A member's name in words, such as "Net revenue" for sales.net_revenue. */
export function memberLabel(member: string): string {
  return nameInWords(member.split(".").at(-1) ?? member);
}
