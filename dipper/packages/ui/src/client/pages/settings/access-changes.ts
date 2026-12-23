// What the People page and the Groups and scopes page share: access.yaml as access.list gives it,
// read again after each change, and why the last change failed.
import type { AccessList } from "@dipper/core/browser";
import { useCallback, useState } from "react";
import { pendingActions } from "../../data/action.ts";
import { errorMessage, useLoad, type Load } from "../../data/load.ts";
import type { PeopleCommands } from "../../stack-api.ts";

/** Runs a change, then reads the list again. A refusal shows as the problem. */
export type Change = (
  key: readonly unknown[],
  work: (api: PeopleCommands) => Promise<unknown>,
) => Promise<void>;

export interface AccessChanges {
  readonly load: Load<AccessList>;
  readonly problem: string | undefined;
  readonly change: Change;
  readonly busy: (key: readonly unknown[]) => boolean;
  /** Reads the list again, after a change made elsewhere, such as in a dialog. */
  readonly reload: () => void;
}

export function useAccessChanges(api: PeopleCommands): AccessChanges {
  const [writes] = useState(pendingActions);
  const pending = writes.use();
  const [changes, setChanges] = useState(0);
  const [problem, setProblem] = useState<string>();
  const load = useLoad(
    useCallback(async () => api.listAccess(), [api]),
    { again: changes },
  );
  const reload = (): void => {
    setChanges((count) => count + 1);
  };
  const change: Change = async (key, work) =>
    writes.run(JSON.stringify(key), async () => {
      setProblem(undefined);
      try {
        await work(api);
      } catch (error) {
        setProblem(errorMessage(error));
      } finally {
        reload();
      }
    });
  return { load, problem, change, busy: (key) => pending.has(JSON.stringify(key)), reload };
}
