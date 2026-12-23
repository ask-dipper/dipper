// App edit operations shared by tile controls, optimistic updates, and layout gestures.
import type { AppEditOp, AppOp } from "@dipper/core/browser";
import { createContext, useContext } from "react";

/**
 * Sends one op to the app's draft, and settles once the page shows the result. Every gesture goes
 * through it, so a new kind of gesture needs no call of its own between the page and the server.
 * A refused op also settles, but only an accepted one calls onSaved.
 */
export type SendOp = (op: AppOp, onSaved?: () => void) => Promise<void>;

/** A batch is atomic. A draft that reports a refusal returns false so the editor can roll back. */
export type SendBatch = (ops: readonly AppEditOp[]) => Promise<boolean> | Promise<void>;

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
