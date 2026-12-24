import { useEffect, useState } from "react";
import { useLoad, type Load } from "./load.ts";
import { useRefreshes } from "./refresh.ts";

/** Recheck permissions when the person returns, without polling while the tab stays open. */
export function useFocusCount(): number {
  const [focus, returned] = useState(0);
  useEffect(() => {
    const back = () => {
      returned((n) => n + 1);
    };
    window.addEventListener("focus", back);
    return () => {
      window.removeEventListener("focus", back);
    };
  }, []);
  return focus;
}

/** A long-lived tab may be displaying an object changed by another person. */
export function useCurrent<T>(read: ((signal: AbortSignal) => Promise<T>) | undefined): Load<T> {
  const focus = useFocusCount();
  const refresh = useRefreshes(read === undefined ? undefined : 10000);
  return useLoad(read, { again: focus + refresh });
}
