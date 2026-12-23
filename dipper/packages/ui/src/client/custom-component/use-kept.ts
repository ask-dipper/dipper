import { useState } from "react";
import type { Load } from "../data/load.ts";

/**
 * The last loaded value while a new one loads. An app's first edit starts its draft, which reads
 * every component's code again, and what the page shows of the code should stay until that comes.
 */
export function useKept<T>(load: Load<T>): Load<T> {
  const [last, setLast] = useState(load);
  if (load.state !== "loading" && load !== last) {
    setLast(load);
  }
  return load.state === "loading" && last.state === "loaded" ? last : load;
}
