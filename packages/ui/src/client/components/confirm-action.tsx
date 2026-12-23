import { useState, type ComponentProps, type ReactNode } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Problem } from "../states/problem.tsx";

interface ConfirmActionProps {
  /** The button that asks, shown until it is pressed and again once the person backs out. */
  readonly trigger: (ask: () => void) => ReactNode;
  /** What the action does, before the two choices. */
  readonly children?: ReactNode;
  readonly confirm: string;
  readonly keep: string;
  readonly size?: ComponentProps<typeof Button>["size"];
  /** Locks both choices. */
  readonly busy?: boolean;
  readonly problem?: string | undefined;
  readonly className: string;
  /** Runs the action. `close` shows the trigger again. */
  readonly onConfirm: (close: () => void) => void;
}

/** An action that asks once more before it runs. */
export function ConfirmAction({
  trigger,
  children,
  confirm,
  keep,
  size,
  busy,
  problem,
  className,
  onConfirm,
}: ConfirmActionProps): ReactNode {
  const [asking, setAsking] = useState(false);
  const close = (): void => {
    setAsking(false);
  };
  if (!asking) {
    return trigger(() => {
      setAsking(true);
    });
  }
  return (
    <div className={className}>
      {children}
      <Button
        type="button"
        size={size}
        variant="destructive"
        disabled={busy}
        onClick={() => {
          onConfirm(close);
        }}
      >
        {confirm}
      </Button>
      <Button type="button" size={size} variant="ghost" disabled={busy} onClick={close}>
        {keep}
      </Button>
      <Problem text={problem} />
    </div>
  );
}
