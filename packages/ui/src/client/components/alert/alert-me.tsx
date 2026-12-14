// "Alert me" on a component (concept/alerts.md#from-a-component): starts an alert from what the
// component shows, with the page's input values copied in. Offered where the page can make
// alerts, on a component that reads a dataset.
import { BellIcon } from "lucide-react";
import { lazy, Suspense, useCallback, useState, type ReactNode, type RefObject } from "react";
import { Button } from "../../../vendor/shadcn/button.tsx";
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

// The form, and the cron parser that reads its schedule, load when someone first opens it.
const AlertForm = lazy(async () => ({ default: (await import("./form.tsx")).AlertForm }));

type StartApi = AlertStartCommands;

/** The form over the query the dataset's alert starts from, once Dipper has worked it out. */
function Starting({ api, dataset }: { readonly api: StartApi; readonly dataset: string }) {
  const { app, inputs } = usePage();
  const start = useLoad(
    useCallback(
      async () => api.alertFromDataset(app.id, dataset, inputs),
      [api, app.id, dataset, inputs],
    ),
    // It starts a form, which the agent's changes elsewhere leave alone.
    { followWrites: false },
  );
  if (start.state === "loading") {
    return <p className="text-[13.5px] text-fg-3">Reading what this shows…</p>;
  }
  if (start.state === "failed") {
    return <Problem text={start.message} className="text-[13.5px]" />;
  }
  return (
    <Suspense fallback={null}>
      <AlertForm api={api} start={start.value} app={app.id} />
    </Suspense>
  );
}

/** The alert commands when the component has a dataset and the page can create alerts. */
export function useAlertApi(dataset: string | undefined): StartApi | undefined {
  const { api } = usePage();
  const { alertFromDataset, previewAlert, createAlert } = api;
  if (
    dataset === undefined ||
    alertFromDataset === undefined ||
    previewAlert === undefined ||
    createAlert === undefined
  ) {
    return undefined;
  }
  return { alertFromDataset, previewAlert, createAlert };
}

export function AlertMeDialog({
  open,
  onOpenChange,
  api,
  dataset,
  title,
  returnFocusTo,
}: {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly api: StartApi;
  readonly dataset: string;
  readonly title?: string | undefined;
  readonly returnFocusTo?: RefObject<HTMLElement | null> | undefined;
}): ReactNode {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="rounded-2xl bg-popover shadow-pop sm:max-w-lg"
        onCloseAutoFocus={
          returnFocusTo === undefined
            ? undefined
            : (event) => {
                event.preventDefault();
                if (returnFocusTo.current?.isConnected === true) {
                  returnFocusTo.current.focus({ preventScroll: true });
                }
              }
        }
      >
        <DialogHeader>
          <DialogTitle>Alert me</DialogTitle>
          <DialogDescription>
            {title ?? "This"} for the dates and filters on the page now, as one number. Relative
            dates move with time.
          </DialogDescription>
        </DialogHeader>
        {open ? <Starting api={api} dataset={dataset} /> : null}
      </DialogContent>
    </Dialog>
  );
}

export function AlertMe({
  dataset,
  title,
}: {
  readonly dataset?: string | undefined;
  readonly title?: string | undefined;
}): ReactNode {
  const alertApi = useAlertApi(dataset);
  const [open, setOpen] = useState(false);
  if (dataset === undefined || alertApi === undefined) {
    return null;
  }
  return (
    <>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Alert me"
        className="[@media(hover:hover)]:opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
        onClick={() => {
          setOpen(true);
        }}
      >
        <BellIcon />
      </Button>
      <AlertMeDialog
        open={open}
        onOpenChange={setOpen}
        api={alertApi}
        dataset={dataset}
        title={title}
      />
    </>
  );
}
