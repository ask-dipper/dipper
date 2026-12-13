import {
  CheckResult,
  ExampleView,
  ItemKey,
  Launch,
  RoutineView,
  type DraftExample,
  type ShareItem,
  type Versioned,
} from "@dipper/core/browser";
import { run } from "../../api.ts";

export const exampleApi = {
  get: async (id: string, signal?: AbortSignal): Promise<ExampleView> =>
    run("example.get", { id }, ExampleView, signal),
  create: async (input: DraftExample): Promise<ExampleView> =>
    run("example.create", input, ExampleView),
  try: async (input: Versioned): Promise<Launch> => run("example.try", input, Launch),
  check: async (input: Versioned): Promise<CheckResult> => run("example.check", input, CheckResult),
  share: async (input: ShareItem): Promise<ExampleView> => run("example.share", input, ExampleView),
  remove: async (input: Versioned): Promise<void> => {
    await run("example.remove", input, ItemKey);
  },
  routine: async (id: string, signal?: AbortSignal): Promise<RoutineView> =>
    run("routine.get", { id }, RoutineView, signal),
};
