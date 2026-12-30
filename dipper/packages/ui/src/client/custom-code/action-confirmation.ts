// The person's yes or no to an action that custom code asks for, whether a custom app's or a card's.
// Dipper draws the question outside the code's frame, so the code can't answer it.
import type { CustomActionPreview } from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";

interface PendingAction {
  readonly preview: CustomActionPreview;
  readonly resolve: (approved: boolean) => void;
}

export function useActionConfirmation(): {
  readonly preview: CustomActionPreview | null;
  readonly confirm: (preview: CustomActionPreview) => Promise<boolean>;
  readonly finish: (approved: boolean) => void;
} {
  const [pending, setPending] = useState<PendingAction | null>(null);
  const pendingRef = useRef<PendingAction | null>(null);
  const confirm = useCallback(async (preview: CustomActionPreview): Promise<boolean> => {
    if (pendingRef.current !== null) {
      throw new Error("Another action confirmation is already open.");
    }
    return new Promise<boolean>((resolve) => {
      const next: PendingAction = { preview, resolve };
      pendingRef.current = next;
      setPending(next);
    });
  }, []);
  const finish = useCallback((approved: boolean): void => {
    const current = pendingRef.current;
    pendingRef.current = null;
    setPending(null);
    current?.resolve(approved);
  }, []);
  useEffect(
    () => () => {
      pendingRef.current?.resolve(false);
      pendingRef.current = null;
    },
    [],
  );
  return { preview: pending?.preview ?? null, confirm, finish };
}
