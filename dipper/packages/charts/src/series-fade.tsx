import { createContext, useContext } from "react";

/**
 * Local extension: the series drawn faded, by data key, so the one a person points at in the
 * legend stands out from them.
 */
export const FadedSeries = createContext<ReadonlySet<string>>(new Set());

const FADED_OPACITY = 0.2;

/** What a series' group takes to fade when its data key is among the faded. */
export function useSeriesFade(dataKey: string): {
  readonly opacity: number;
  readonly style: { readonly transition: string };
} {
  const faded = useContext(FadedSeries).has(dataKey);
  return {
    opacity: faded ? FADED_OPACITY : 1,
    style: { transition: "opacity var(--theme-quick) var(--theme-ease)" },
  };
}
