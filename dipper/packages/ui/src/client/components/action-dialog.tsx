// The frame every settings dialog shares: a title, a line on what the change does, its fields,
// and Cancel beside the button that commits it. A refusal from the command shows in the dialog,
// such as a sign-in the change needs or groups too wide for the app's data.
import { ArrowLeftIcon } from "lucide-react";
import { Problem } from "../states/problem.tsx";
import type { ReactNode, RefObject, SyntheticEvent } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../../vendor/shadcn/dialog.tsx";
import { useAction } from "../data/action.ts";

interface ActionDialogProps {
  readonly title: string;
  readonly back?: { readonly label: string; readonly onClick: () => void };
  readonly description: ReactNode;
  /** The button that commits the change, and what it says while the change runs. */
  readonly submit: { readonly label: string; readonly busy: string };
  /** Archive's button is red. */
  readonly destructive?: boolean;
  /** Keeps the button off, such as while nothing has changed. */
  readonly disabled?: boolean;
  /** Runs the change. The dialog closes once it succeeds, or at once when it returns nothing. */
  readonly onSubmit: () => Promise<void> | void;
  readonly onClose: () => void;
  /** Where keyboard focus returns when this dialog closes, e.g. the menu trigger that opened it. */
  readonly returnFocusTo?: RefObject<HTMLElement | null>;
  readonly children?: ReactNode;
}

/** A dialog's onCloseAutoFocus that sends focus to `to`, such as the button behind a menu. */
export function focusBack(to: RefObject<HTMLElement | null>): (event: Event) => void {
  return (event) => {
    event.preventDefault();
    if (to.current?.isConnected === true) {
      to.current.focus({ preventScroll: true });
    }
  };
}

export function ActionDialog(props: ActionDialogProps): ReactNode {
  const { title, description, submit, destructive = false, disabled = false } = props;
  const { onSubmit, onClose, returnFocusTo, children } = props;
  const { busy, problem, run } = useAction();
  const send = (event: SyntheticEvent<HTMLFormElement>): void => {
    event.preventDefault();
    run(async () => {
      await onSubmit();
      onClose();
    });
  };
  const dismiss = (): void => {
    if (!busy) {
      onClose();
    }
  };
  return (
    <Dialog open onOpenChange={dismiss}>
      <DialogContent
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-card shadow-pop sm:max-w-md"
        onCloseAutoFocus={returnFocusTo === undefined ? undefined : focusBack(returnFocusTo)}
      >
        <form onSubmit={send} className="flex flex-col gap-4">
          {props.back === undefined ? null : (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="-ml-2 w-fit"
              disabled={busy}
              onClick={props.back.onClick}
            >
              <ArrowLeftIcon />
              {props.back.label}
            </Button>
          )}
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            <DialogDescription>{description}</DialogDescription>
          </DialogHeader>
          {children}
          <Problem text={problem} className="text-body text-destructive" />
          <DialogFooter>
            <Button type="button" variant="outline" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button
              type="submit"
              variant={destructive ? "destructive" : "default"}
              disabled={busy || disabled}
            >
              {busy ? submit.busy : submit.label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
