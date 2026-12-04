import { useState } from "react";

/** Local changes to a snapshot, discarded once a fresh server snapshot takes its place. */
export function useOverlay<T>(source: object): {
  readonly values: ReadonlyMap<string, T>;
  readonly keep: (id: string, value: T) => void;
} {
  const [overlay, setOverlay] = useState({ source, values: new Map<string, T>() });
  const current = overlay.source === source ? overlay : { source, values: new Map<string, T>() };
  if (current !== overlay) {
    setOverlay(current);
  }
  const keep = (id: string, value: T) => {
    setOverlay((before) =>
      before.source === source
        ? { source, values: new Map([...before.values, [id, value]]) }
        : before,
    );
  };
  return { values: current.values, keep };
}
