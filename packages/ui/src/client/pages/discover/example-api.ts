import { itemApi } from "./item-api.ts";
import {
  CheckResult,
  ExampleView,
  Launch,
  RoutineView,
  type DraftExample,
  type Versioned,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const exampleApi = {
  ...itemApi<DraftExample, typeof ExampleView>("example", ExampleView),
  try: async (input: Versioned): Promise<Launch> => run("example.try", input, Launch),
  check: async (input: Versioned): Promise<CheckResult> => run("example.check", input, CheckResult),
  routine: async (id: string, signal?: AbortSignal): Promise<RoutineView> =>
    run("routine.get", { id }, RoutineView, signal),
};
