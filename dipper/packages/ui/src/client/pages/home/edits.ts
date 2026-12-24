// Present a drag immediately, but give each write the version returned by the previous one.
// An error discards the unsaved preview and reloads. Never replay stale edits onto a new desk.
import { arrange, type HomeDesktop, type HomeEdit, type HomeLayout } from "@dipper/core/browser";
import { useLayoutEffect, useRef } from "react";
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

type Write = (changes: HomeEdit[] | "publish") => Promise<boolean>;
export interface Edits {
  readonly edit: (change: HomeEdit | HomeEdit[]) => void;
  /** Like `edit`, and answers whether the change was saved. */
  readonly save: (change: HomeEdit) => Promise<boolean>;
  /** The layout with every change so far, even for a drag that began before the last one. */
  readonly current: () => HomeLayout;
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

function failed({ toast, refreshPins, refreshNumbers, reload }: Writes, error: unknown): void {
  toast(errorMessage(error), { ms: 6500 });
  refreshPins();
  refreshNumbers();
  reload();
}

/** What `arrange` says about a change it can't make. */
export const wontFit = (error: unknown): string =>
  error instanceof Error ? error.message : "That change won’t fit.";

interface Pending {
  readonly request: Promise<HomeDesktop>;
  readonly layout: HomeLayout;
}
const newer = (before: HomeDesktop, next: HomeDesktop): HomeDesktop =>
  before.version > next.version ? before : next;

/** The newest desktop, for a handler from an earlier render such as a drag's release. */
function useLatest({ desktop, change }: Writes) {
  const latest = useRef(desktop);
  useLayoutEffect(() => {
    latest.current = desktop;
  }, [desktop]);
  return {
    latest,
    accept: (next: HomeDesktop): void => {
      latest.current = newer(latest.current, next);
      change((before) => newer(before, next));
    },
  };
}

export function useEdits(writes: Writes): Edits {
  const { api, desktop, change, toast } = writes;
  const tail = useRef<Pending | undefined>(undefined);
  const confirmed = useRef(desktop);
  const { latest, accept } = useLatest(writes);
  const current = (): HomeLayout => tail.current?.layout ?? latest.current.layout;
  const write: Write = async (ops) => {
    if (!desktop.canSave) {
      return false;
    }
    const previous = tail.current;
    if (!previous) {
      confirmed.current = latest.current;
    }
    let layout = current();
    try {
      if (ops !== "publish") {
        const arranged = preview(layout, ops);
        layout = arranged;
        change((before) => ({ ...before, layout: arranged }));
      }
    } catch (error) {
      toast(wontFit(error));
      return false;
    }
    const request = (previous?.request ?? Promise.resolve(confirmed.current)).then(async (base) =>
      ops === "publish" ? api.setHomeStarter(base) : api.editHomeLayout(base, ops),
    );
    tail.current = { request, layout };
    return request.then(
      (next) => {
        confirmed.current = next;
        if (tail.current?.request === request) {
          tail.current = undefined;
          accept(next);
        }
        saved(writes, ops);
        return true;
      },
      (error: unknown) => {
        if (tail.current?.request === request) {
          tail.current = undefined;
          accept(confirmed.current);
          failed(writes, error);
        }
        return false;
      },
    );
  };
  return {
    edit: (op) => {
      void write(Array.isArray(op) ? op : [op]);
    },
    save: async (op) => write([op]),
    current,
    publish: () => {
      void write("publish");
    },
  };
}
