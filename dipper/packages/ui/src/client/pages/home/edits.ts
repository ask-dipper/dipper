// Present a drag immediately, but give each write the version returned by the previous one.
// An error discards the unsaved preview and reloads. Never replay stale edits onto a new desk.
import { arrange, type HomeDesktop, type HomeEdit, type HomeLayout } from "@dipper/core/browser";
import { useRef } from "react";
import type { Api } from "../../api.ts";
import type { ShowToast } from "../../components/toast.tsx";
import { errorMessage, type Change } from "../../data/load.ts";

interface Writes {
  readonly api: Api;
  readonly desktop: HomeDesktop;
  readonly change: Change<HomeDesktop>;
  readonly reload: () => void;
  readonly refreshPins: () => void;
  readonly refreshNumbers: () => void;
  readonly toast: ShowToast;
}

type Edit = (change: HomeEdit | HomeEdit[]) => void;
type Write = (changes: HomeEdit[] | "publish") => void;
export interface Edits {
  readonly edit: Edit;
  readonly publish: () => void;
}

function preview(layout: HomeLayout, changes: HomeEdit[]) {
  let next = layout;
  for (const change of changes) {
    if (change.op !== "reset") {
      next = arrange(next, change);
    }
  }
  return next;
}

function saved({ refreshPins, refreshNumbers, toast }: Writes, ops: HomeEdit[] | "publish"): void {
  if (ops === "publish") {
    toast("Set the team’s starting Home.", { success: true });
    return;
  }
  if (ops.some(({ op }) => op === "reset" || op === "remove" || op === "add")) {
    refreshNumbers();
    refreshPins();
  }
  if (ops.some(({ op }) => op === "reset")) {
    toast("Restored the starting layout.", { success: true });
  }
}

interface Pending {
  readonly request: Promise<HomeDesktop>;
  readonly layout: HomeLayout;
}
function accept(change: Change<HomeDesktop>, next: HomeDesktop): void {
  change((before) => (before.version > next.version ? before : next));
}

export function useEdits(writes: Writes): Edits {
  const { api, desktop, change, toast, reload } = writes;
  const tail = useRef<Pending | undefined>(undefined);
  const confirmed = useRef(desktop);
  const write: Write = (ops) => {
    if (!desktop.canSave) {
      return;
    }
    const previous = tail.current;
    if (!previous) {
      confirmed.current = desktop;
    }
    let layout = previous?.layout ?? desktop.layout;
    try {
      if (ops !== "publish") {
        const arranged = preview(layout, ops);
        layout = arranged;
        change((before) => ({ ...before, layout: arranged }));
      }
    } catch (error) {
      toast(error instanceof Error ? error.message : "That change won’t fit.");
      return;
    }
    const request = (previous?.request ?? Promise.resolve(desktop)).then(async (current) =>
      ops === "publish" ? api.setHomeStarter(current) : api.editHomeLayout(current, ops),
    );
    tail.current = { request, layout };
    void request.then(
      (next) => {
        confirmed.current = next;
        if (tail.current?.request === request) {
          tail.current = undefined;
          accept(change, next);
        }
        saved(writes, ops);
      },
      (error: unknown) => {
        if (tail.current?.request === request) {
          tail.current = undefined;
          toast(errorMessage(error), { ms: 6500 });
          accept(change, confirmed.current);
          writes.refreshPins();
          writes.refreshNumbers();
          reload();
        }
      },
    );
  };
  return {
    edit: (op) => {
      write(Array.isArray(op) ? op : [op]);
    },
    publish: () => {
      write("publish");
    },
  };
}
