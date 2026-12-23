import { useState, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { useAction } from "../data/action.ts";
import { Problem } from "../states/problem.tsx";

interface ConfirmRemoveProps {
  readonly name: string;
  readonly action?: "Remove" | "Revoke" | "Turn off" | "Disconnect" | "Sign out";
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
  const [asking, setAsking] = useState(false);
  const { busy, problem, run } = useAction({ again: true });
  return asking ? (
    <div className="inline-flex flex-wrap gap-2">
      <Button
        size="sm"
        variant="destructive"
        disabled={busy}
        onClick={() => {
          run(async () => {
            await onConfirm();
            setAsking(false);
          });
        }}
      >
        Yes, {action.toLowerCase()}
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => {
          setAsking(false);
        }}
      >
        Cancel
      </Button>
      <Problem text={problem} />
    </div>
  ) : (
    <span className="inline-flex gap-2">
      {beside}
      <Button
        size="sm"
        variant={variant}
        disabled={disabled}
        aria-label={`${action} ${name}`}
        onClick={() => {
          setAsking(true);
        }}
      >
        {action}
      </Button>
    </span>
  );
}
