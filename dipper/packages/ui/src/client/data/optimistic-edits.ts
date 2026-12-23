// Shows consecutive edits immediately, and sends them one by one in the order they were made.
import type { AppOp } from "@dipper/core/browser";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SendOp } from "./app-edit.ts";

export type Preview<T> = (current: T, op: AppOp) => T | "send directly" | undefined;

export function useOptimisticEdits<T extends object>(
  saved: T,
  edit: SendOp | undefined,
  preview: Preview<T>,
): { shown: T; send: SendOp } {
  const [shown, setShown] = useState<T>();
  const now = useRef<T | undefined>(undefined);
  const latest = useRef({ saved, edit });
  const waiting = useRef(0);
  const tail = useRef(Promise.resolve());
  useEffect(() => {
    latest.current = { saved, edit };
  });
  const send = useCallback<SendOp>(
    async (...args) => {
      const { saved: current, edit: write } = latest.current;
      if (write === undefined) {
        return;
      }
      const next = preview(now.current ?? current, args[0]);
      if (next === undefined) {
        return;
      }
      if (next === "send directly") {
        await write(...args);
        return;
      }
      const push = (value: T | undefined): void => {
        now.current = value;
        setShown(value);
      };
      push(next);
      const idle = waiting.current === 0;
      waiting.current += 1;
      const settled = (): void => {
        waiting.current -= 1;
        if (waiting.current === 0) {
          push(undefined);
        }
      };
      // The caller reports failures. A failed write must not leave later edits waiting.
      const sent = idle ? write(...args) : tail.current.then(async () => write(...args));
      tail.current = sent.then(settled, settled);
      await tail.current;
    },
    [preview],
  );
  return { shown: shown ?? saved, send };
}
