import { pendingActions } from "../data/action.ts";
import { errorMessage } from "../data/load.ts";

const menus = new WeakMap<object, ReturnType<typeof pendingActions>>();

interface MenuWork {
  readonly busy: boolean;
  readonly run: (work: () => Promise<void>) => void;
}

/** Keeps a command busy even when choosing it closes the menu and unmounts its items. */
export function useMenuWork(api: object, key: string, notify: (text: string) => void): MenuWork {
  let actions = menus.get(api);
  if (actions === undefined) {
    actions = pendingActions();
    menus.set(api, actions);
  }
  const { run, use: usePending } = actions;
  return {
    busy: usePending().has(key),
    run: (work: () => Promise<void>): void => {
      void run(key, work).catch((error: unknown) => {
        notify(errorMessage(error));
      });
    },
  };
}
