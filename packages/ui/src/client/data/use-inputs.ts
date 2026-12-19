// The page's input values live in the URL, so a link reproduces the view. A missing value takes
// the input's default, which dataset.run applies. A view in a chat has no URL of its own, so it
// passes `report`: the values stay in memory, and each change goes to `report`. The agent's view
// changes set several inputs at once, through the same path (concept/chat.md).
import { inputsFromSearch, inputsToSearch, type App, type Weekday } from "@dipper/core/browser";
import { useCallback, useMemo, useState } from "react";
import type { Inputs } from "../api.ts";
import { navigate, useSearch } from "../navigation/location.tsx";

export function useInputs(
  app: Pick<App, "inputs" | "datasets">,
  weekStart: Weekday,
  report?: (inputs: Inputs) => void,
): [Inputs, (name: string, value: unknown) => void, (values: Inputs) => void] {
  const address = useSearch();
  const [local, setLocal] = useState("");
  const search = report === undefined ? address : local;
  const inputs = useMemo(
    () => inputsFromSearch(app, new URLSearchParams(search), weekStart),
    [app, search, weekStart],
  );
  const changeAll = useCallback(
    (values: Inputs) => {
      const next = inputsToSearch(app, { ...inputs, ...values });
      if (report === undefined) {
        const query = next.toString();
        const url = `${window.location.pathname}${query === "" ? "" : `?${query}`}`;
        navigate(url);
      } else {
        report(inputsFromSearch(app, next, weekStart));
        setLocal(next.toString());
      }
    },
    [app, inputs, report, weekStart],
  );
  const change = useCallback(
    (name: string, value: unknown) => {
      changeAll({ [name]: value });
    },
    [changeAll],
  );
  return [inputs, change, changeAll];
}
