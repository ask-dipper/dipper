// The metric in the address after "#", such as /metrics#sales.net_revenue.
import { navigate, useHash } from "../../navigation/router.tsx";

function decoded(hash: string): string | undefined {
  const text = hash.replace(/^#/u, "");
  if (text === "") {
    return undefined;
  }
  try {
    return decodeURIComponent(text);
  } catch {
    // A stray "%" in the address, which names no metric.
    return undefined;
  }
}

/** The metric's name the address ends with, or undefined when it names none. */
export function useAddressedMetric(): string | undefined {
  return decoded(useHash());
}

/** Puts a metric in the address without a new Back step, so a copied link opens on it. */
export function addressMetric(name: string): void {
  navigate(`#${encodeURIComponent(name)}`, { replace: true });
}
