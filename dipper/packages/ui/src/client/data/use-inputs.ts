// The page's input values live in the URL, so a link reproduces the view. A missing value takes
// the input's default, which dataset.run applies. Chat and Home windows keep a local query instead.
// Both kinds of view parse and write the same values, including changes from the agent.
import { inputsFromSearch, inputsToSearch, type App, type Weekday } from "@dipper/core/browser";
import { useCallback, useMemo, useRef, useState } from "react";
import type { Inputs } from "../api.ts";
import { navigate, useSearch } from "../navigation/location.tsx";

/**
 * Changes one input. `replace` makes it part of the change before it, as the rest of a slider's
 * drag is, so Back undoes both at once.
 */
export type ChangeInput = (
  name: string,
  value: unknown,
  options?: { readonly replace?: boolean },
) => void;

export interface LocalInputs {
  readonly initial?: Inputs;
  readonly report?: ((inputs: Inputs) => void) | undefined;
}

export function useInputs(
  app: Pick<App, "inputs" | "datasets">,
  weekStart: Weekday,
  local?: LocalInputs,
): {
  inputs: Inputs;
  change: ChangeInput;
  apply: (values: Inputs) => void;
  params: URLSearchParams;
} {
  const address = useSearch();
  const [localQuery, setQuery] = useState(() =>
    local?.initial ? inputsToSearch(app, local.initial).toString() : "",
  );
  const latest = useRef(localQuery);
  const inPage = local === undefined;
  const report = local?.report;
  const search = inPage ? address : localQuery;
  const params = useMemo(() => new URLSearchParams(search), [search]);
  const inputs = useMemo(() => inputsFromSearch(app, params, weekStart), [app, params, weekStart]);
  const write = useCallback(
    (values: Inputs, options: { readonly replace?: boolean } = {}) => {
      // Several changes can come before the page draws again, so each starts from the last.
      const now = inPage ? window.location.search : latest.current;
      const before = inputsFromSearch(app, new URLSearchParams(now), weekStart);
      const next = inputsToSearch(app, { ...before, ...values });
      if (inPage) {
        const query = next.toString();
        const url = `${window.location.pathname}${query === "" ? "" : `?${query}`}`;
        navigate(url, options);
      } else {
        report?.(inputsFromSearch(app, next, weekStart));
        latest.current = next.toString();
        setQuery(latest.current);
      }
    },
    [app, inPage, report, weekStart],
  );
  const change = useCallback<ChangeInput>(
    (name, value, options) => {
      write({ [name]: value }, options);
    },
    [write],
  );
  return { inputs, change, apply: write, params };
}
