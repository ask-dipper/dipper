// Something a settings page reads and changes. A command that answers with the new state shows it
// at once, and any other change reads it again quietly, so nothing on the page goes back to loading.
import { useCallback, useState } from "react";
import { settle, useLoad, type Load } from "../../../data/load.ts";

export interface Fresh<T> {
  readonly load: Load<T>;
  /** Shows this newer answer. */
  readonly keep: (value: T) => void;
  /** Reads it again and answers with what it read, or keeps what shows if that fails. */
  readonly refresh: () => Promise<T | undefined>;
}

export function useFresh<T>(read: () => Promise<T>): Fresh<T> {
  const load = useLoad(read);
  const [newer, setNewer] = useState<{ readonly over: Load<T>; readonly value: T }>();
  const keep = useCallback(
    (value: T): void => {
      setNewer({ over: load, value });
    },
    [load],
  );
  const refresh = useCallback(async (): Promise<T | undefined> => {
    const again = await settle(read());
    if (again.state !== "loaded") {
      return undefined;
    }
    setNewer({ over: load, value: again.value });
    return again.value;
  }, [load, read]);
  const shown: Load<T> =
    newer !== undefined && newer.over === load ? { state: "loaded", value: newer.value } : load;
  return { load: shown, keep, refresh };
}
