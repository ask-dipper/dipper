import type { ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useAction } from "../data/action.ts";
import { ConfirmAction } from "./confirm-action.tsx";

interface ConfirmRemoveProps {
  readonly name: string;
  readonly action?: "Remove" | "Forget" | "Revoke" | "Turn off" | "Disconnect" | "Sign out";
  readonly variant?: "outline" | "ghost";
  readonly disabled?: boolean;
  readonly beside?: ReactNode;
  readonly onConfirm: () => Promise<void>;
}

/** Asks before removing a row, and keeps both choices locked while its command runs. */
export function ConfirmRemove({
  name,
  action = "Remove",
  variant = "outline",
  disabled,
  beside,
  onConfirm,
}: ConfirmRemoveProps): ReactNode {
  const { busy, problem, run } = useAction({ again: true });
  return (
    <ConfirmAction
      className="inline-flex flex-wrap gap-2"
      size="sm"
      confirm={`Yes, ${action.toLowerCase()}`}
      keep="Cancel"
      busy={busy}
      problem={problem}
      onConfirm={(close) => {
        run(async () => {
          await onConfirm();
          close();
        });
      }}
      trigger={(ask) => (
        <span className="inline-flex gap-2">
          {beside}
          <Button
            size="sm"
            variant={variant}
            disabled={disabled}
            aria-label={`${action} ${name}`}
            onClick={ask}
          >
            {action}
          </Button>
        </span>
      )}
    />
  );
}
