import { useState } from "react";
import { useLoad, type Load } from "../../data/load.ts";

/** What `read` gives, read the first time the view it's for opens, and kept as views change. */
export function useReadOnceOpen<T>(
  read: (signal: AbortSignal) => Promise<T>,
  open: boolean,
): Load<T> {
  const [opened, setOpened] = useState(open);
  if (open && !opened) {
    setOpened(true);
  }
  return useLoad(opened ? read : undefined);
}
