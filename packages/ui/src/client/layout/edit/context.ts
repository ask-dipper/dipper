// What a gesture on the layout ends in (concept/apps.md#layout): an op, the same one the agent
// calls. Without a way to send one, as for a viewer or a view in a chat, the layout only shows the
// app.
import type { AppOp } from "@dipper/core/browser";
import { createContext, useContext } from "react";

/**
 * Sends one op to the app's draft, and settles once the page shows the result. Every gesture goes
 * through it, so a new kind of gesture needs no call of its own between the page and the server.
 */
export type SendOp = (op: AppOp) => Promise<void>;

/** The op that sets a component's fields, as a hand edit sends it. Null removes a field. */
export const update = (id: string, set: Readonly<Record<string, unknown>>): AppOp => ({
  op: "component.update",
  id,
  set,
});

const Edit = createContext<SendOp | undefined>(undefined);

/** Gives the components in a layout the way to send an op, while the layout is edited. */
export const EditProvider = Edit.Provider;

/** The way to send an op, for a component that is edited in place, or undefined when it only shows. */
export const useEdit = (): SendOp | undefined => useContext(Edit);
