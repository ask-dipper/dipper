// "Alert me" on a component (concept/alerts.md#from-a-component): starts an alert from what the
// component shows, with the page's input values copied in. Its card actions (card-actions.tsx)
// offer it where the page can make alerts, on a component that reads a dataset.
import { lazy, Suspense, useCallback, type ReactNode, type RefObject } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../../../vendor/shadcn/dialog.tsx";
import { Problem } from "../../states/problem.tsx";
import type { AlertStartCommands } from "../../stack-api.ts";
import { useLoad } from "../../data/load.ts";
import { usePage } from "../../page.ts";
import { COMPONENTS } from "../../wording/components.ts";
import { useWording } from "../../wording/level.tsx";
import { focusBack } from "../action-dialog.tsx";
import { CustomChat } from "../custom-chat.tsx";

// Load the form when someone first opens it.
const AlertForm = lazy(async () => ({ default: (await import("./form.tsx")).AlertForm }));

/** The form over the query the dataset's alert starts from, once Dipper has worked it out. */
function Starting({
  api,
  dataset,
  shows,
  title,
  onClose,
}: {
  readonly api: AlertStartCommands;
  readonly dataset: string;
  readonly shows: readonly string[] | undefined;
  readonly title: string | undefined;
  readonly onClose: () => void;
}) {
  const say = useWording(COMPONENTS);
  const { app, inputs } = usePage();
  const start = useLoad(
    useCallback(
      async () => api.checkFromDataset(app.id, dataset, inputs),
      [api, app.id, dataset, inputs],
    ),
    // It starts a form, which the agent's changes elsewhere leave alone.
    { followWrites: false },
  );
  if (start.state === "loading") {
    return <p className="text-body text-fg-3">Reading what this shows…</p>;
  }
  if (start.state === "failed") {
    return <Problem text={start.message} className="text-body" />;
  }
  if (start.value.noPreset !== undefined) {
    return (
      <div className="flex flex-col gap-3">
        <p className="text-body text-fg-2">{say("alertNeedsCondition")}</p>
        <CustomChat
          variant="outline"
          draft={say("customAlert", { measure: title ?? dataset, dataset, app: app.id })}
          onClose={onClose}
          disabled={false}
        />
      </div>
    );
  }
  return (
    <Suspense fallback={null}>
      <AlertForm
        api={api}
        start={start.value}
        app={app.id}
        dataset={dataset}
        shows={shows}
        onClose={onClose}
      />
    </Suspense>
  );
}

/** The alert commands when the component has a dataset and the page can create alerts. */
export function useAlertApi(dataset: string | undefined): AlertStartCommands | undefined {
  const { api } = usePage();
  const { checkFromDataset, previewCheck, createAlert } = api;
  if (
    dataset === undefined ||
    checkFromDataset === undefined ||
    previewCheck === undefined ||
    createAlert === undefined
  ) {
    return undefined;
  }
  return { checkFromDataset, previewCheck, createAlert };
}

export function AlertMeDialog({
  open,
  onOpenChange,
  api,
  dataset,
  shows,
  title,
  returnFocusTo,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly api: AlertStartCommands;
  readonly dataset: string;
  /** The measures the component shows, in its order, for the form to start on. */
  readonly shows: readonly string[] | undefined;
  readonly title?: string | undefined;
  readonly returnFocusTo: RefObject<HTMLElement | null>;
}): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="rounded-card bg-popover shadow-pop sm:max-w-lg"
        onCloseAutoFocus={focusBack(returnFocusTo)}
      >
        <DialogHeader>
          <DialogTitle>Alert me</DialogTitle>
          <DialogDescription>
            {title ?? "This"} for the dates and filters on the page now, as one number. Relative
            dates move with time.
          </DialogDescription>
        </DialogHeader>
        {open ? (
          <Starting
            api={api}
            dataset={dataset}
            shows={shows}
            title={title}
            onClose={() => {
              onOpenChange(false);
            }}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
