// Something a settings page reads and changes. A command that answers with the new state shows it
// at once, and any other change reads it again quietly, so nothing on the page goes back to loading.
import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { settle, useLoad, type Load, type LoadOptions } from "../../../data/load.ts";

export interface Fresh<T> {
  readonly load: Load<T>;
  /** Shows this newer answer. */
  readonly keep: (value: T) => void;
  /** Reads it again and answers with what it read, or keeps what shows if that fails. */
  readonly refresh: () => Promise<T | undefined>;
}

/** `again` is a count that reads it again, quietly, each time it changes. */
export function useFresh<T>(
  read: () => Promise<T>,
  options: Pick<LoadOptions<T>, "again"> = {},
): Fresh<T> {
  const load = useLoad(read, options);
  // An answer goes over what is loaded when it comes, which can be newer than when it was asked.
  const latest = useRef(load);
  useLayoutEffect(() => {
    latest.current = load;
  }, [load]);
  const [newer, setNewer] = useState<{ readonly over: Load<T>; readonly value: T }>();
  const keep = useCallback((value: T): void => {
    setNewer({ over: latest.current, value });
  }, []);
  const refresh = useCallback(async (): Promise<T | undefined> => {
    const again = await settle(read());
    if (again.state !== "loaded") {
      return undefined;
    }
    keep(again.value);
    return again.value;
  }, [keep, read]);
  const shown: Load<T> =
    newer !== undefined && newer.over === load ? { state: "loaded", value: newer.value } : load;
  return { load: shown, keep, refresh };
}
