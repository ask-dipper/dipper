// App edit operations shared by tile controls and layout gestures, and the app as they leave it.
import type { App, AppOp } from "@dipper/core/browser";
import { createContext, useCallback, useContext, useLayoutEffect, useRef } from "react";
import { previewOp } from "../layout/edit/preview.ts";
import { useAhead } from "./ahead.ts";

/**
 * Sends one op to the app's draft, and settles once the page shows the result. Every gesture goes
 * through it, so a new kind of gesture needs no call of its own between the page and the server.
 * A refused op also settles, but only an accepted one calls onSaved.
 */
export type SendOp = (op: AppOp, onSaved?: () => void) => Promise<void>;

/** A batch is atomic. A draft that reports a refusal returns false so the editor can roll back. */
export type SendBatch = (ops: readonly AppOp[]) => Promise<boolean> | Promise<void>;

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

/**
 * The app as the edits being saved leave it, and the way to send one through `save` (concept/apps.md#hand-edits).
 * Each control builds its op from what is drawn, so two quick clicks build on each other. An op
 * that changes nothing isn't sent, and one the page can't work out shows once the server answers.
 */
export function useAppAhead<T extends App | undefined>(
  saved: T,
  save: SendOp,
): { readonly app: T | App; readonly edit: SendOp } {
  const { shown, draw } = useAhead<T | App>(saved);
  const latest = useRef(shown);
  useLayoutEffect(() => {
    latest.current = shown;
  });
  const edit = useCallback<SendOp>(
    async (op, onSaved) => {
      const now = latest.current;
      if (now === undefined || previewOp(now, op) !== now) {
        await draw((app) => (app && previewOp(app, op)) ?? app, save(op, onSaved));
      }
    },
    [draw, save],
  );
  return { app: shown, edit };
}
