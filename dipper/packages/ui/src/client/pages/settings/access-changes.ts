// What the People page and the Groups and scopes page share: access.yaml as access.list gives it,
// read again after each change, and why the last change failed.
import type { AccessList } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import { pendingActions } from "../../data/action.ts";
import { useLoadSaves, type Patch } from "../../data/ahead.ts";
import { errorMessage, useLoad, type Load } from "../../data/load.ts";
import type { PeopleCommands } from "../../stack-api.ts";

type Work = (api: PeopleCommands) => Promise<unknown>;

/** Runs a change, then reads the list again. A refusal shows as the problem. */
export type Change = (key: readonly unknown[], work: Work) => Promise<void>;

/** The same for a change the list can show at once (access-patches.ts). A refusal takes it back. */
export type Draw = (patch: Patch<AccessList>, work: Work) => void;

export interface AccessChanges {
  readonly load: Load<AccessList>;
  readonly problem: string | undefined;
  readonly change: Change;
  readonly draw: Draw;
  readonly busy: (key: readonly unknown[]) => boolean;
  /** Reads the list again, after a change made elsewhere, such as in a dialog. */
  readonly reload: () => void;
}

export function useAccessChanges(api: PeopleCommands): AccessChanges {
  const [writes] = useState(pendingActions);
  const pending = writes.use();
  const [changes, setChanges] = useState(0);
  const [problem, setProblem] = useState<string>();
  const { load, send } = useLoadSaves(
    useLoad(
      useCallback(async () => api.listAccess(), [api]),
      { again: changes },
    ),
  );
  const reload = (): void => {
    setChanges((count) => count + 1);
  };
  const said = async (saving: () => Promise<unknown>): Promise<void> => {
    setProblem(undefined);
    try {
      await saving();
    } catch (error) {
      setProblem(errorMessage(error));
    } finally {
      reload();
    }
  };
  const change: Change = async (key, work) =>
    writes.run(JSON.stringify(key), async () => said(async () => work(api)));
  const draw: Draw = (patch, work) => {
    void said(async () => send(patch, async () => work(api)));
  };
  return { load, problem, change, draw, busy: (key) => pending.has(JSON.stringify(key)), reload };
}
