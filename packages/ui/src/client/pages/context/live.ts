import { useEffect, useState } from "react";
import { useLoad, type Load } from "../../data/load.ts";
import { useRefreshes } from "../../data/refresh.ts";

/** A long-lived tab may be displaying an object changed by another person. */
export function useCurrent<T>(read: ((signal: AbortSignal) => Promise<T>) | undefined): Load<T> {
  const [focus, returned] = useState(0);
  const refresh = useRefreshes(read === undefined ? undefined : 10000);
  useEffect(() => {
    const back = () => {
      returned((n) => n + 1);
    };
    window.addEventListener("focus", back);
    return () => {
      window.removeEventListener("focus", back);
    };
  }, []);
  return useLoad(read, { again: focus + refresh });
}
