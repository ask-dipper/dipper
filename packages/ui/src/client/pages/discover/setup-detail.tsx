import { useCallback, type ReactNode } from "react";
import { useCurrent } from "../../data/current.ts";
import { Problem } from "../../states/problem.tsx";

interface SetupProps<T> {
  id: string;
  read: (id: string, signal: AbortSignal) => Promise<T>;
  waiting: string;
  preview: (item: T) => ReactNode;
  children: ReactNode;
}

/** Keep setup and bookmark actions behind the same live access check. */
export function SetupDetail<T>({ id, read, waiting, preview, children }: SetupProps<T>): ReactNode {
  const load = useCurrent(useCallback(async (signal: AbortSignal) => read(id, signal), [id, read]));
  if (load.state === "loading") {
    return <p role="status">{waiting}</p>;
  }
  if (load.state === "failed") {
    return <Problem text={load.message} />;
  }
  return (
    <>
      {preview(load.value)}
      <div className="border-t border-line-faint pt-3">{children}</div>
    </>
  );
}
