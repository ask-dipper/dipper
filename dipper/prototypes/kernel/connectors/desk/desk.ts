// The helpdesk: customers' messages and the replies to them. It owns the conversations, not Dipper.
export interface Message { readonly id: string; readonly by: "customer" | "us" | "staff"; readonly text: string }
export interface Desk {
  /** `customer` is the address the helpdesk checked, never one that a message claims. */
  readonly read: (conversation: string) => Promise<{ readonly customer: string; readonly assigned: boolean; readonly messages: readonly Message[] }>;
  /** The same `ref` twice sends once. */
  readonly send: (conversation: string, text: string, ref: string) => Promise<void>;
  /** Gives it to a person. */
  readonly assign: (conversation: string) => Promise<void>;
}
