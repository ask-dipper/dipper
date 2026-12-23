// The page's input values live in the URL, so a link reproduces the view. A missing value takes
// the input's default, which dataset.run applies. A view in a chat has no URL of its own, so it
// passes `report`: the values stay in memory, and each change goes to `report`. The agent's view
// changes set several inputs at once, through the same path (concept/chat.md).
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

export function useInputs(
  app: Pick<App, "inputs" | "datasets">,
  weekStart: Weekday,
  report?: (inputs: Inputs) => void,
): [Inputs, ChangeInput, (values: Inputs) => void] {
  const address = useSearch();
  const [local, setLocal] = useState("");
  const latest = useRef("");
  const search = report === undefined ? address : local;
  const inputs = useMemo(
    () => inputsFromSearch(app, new URLSearchParams(search), weekStart),
    [app, search, weekStart],
  );
  const write = useCallback(
    (values: Inputs, options: { readonly replace?: boolean } = {}) => {
      // Several changes can come before the page draws again, so each starts from the last.
      const now = report === undefined ? window.location.search : latest.current;
      const before = inputsFromSearch(app, new URLSearchParams(now), weekStart);
      const next = inputsToSearch(app, { ...before, ...values });
      if (report === undefined) {
        const query = next.toString();
        const url = `${window.location.pathname}${query === "" ? "" : `?${query}`}`;
        navigate(url, options);
      } else {
        report(inputsFromSearch(app, next, weekStart));
        latest.current = next.toString();
        setLocal(latest.current);
      }
    },
    [app, report, weekStart],
  );
  const changeAll = useCallback(
    (values: Inputs) => {
      write(values);
    },
    [write],
  );
  const change = useCallback<ChangeInput>(
    (name, value, options) => {
      write({ [name]: value }, options);
    },
    [write],
  );
  return [inputs, change, changeAll];
}
