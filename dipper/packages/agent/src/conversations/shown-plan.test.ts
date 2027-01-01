// A plan a conversation saved before long-running work was removed still opens.
import { expect, it } from "bun:test";
import { PLAN } from "../content/command-names.ts";
import { shownOf } from "./shown.ts";

const plan = {
  title: "Bring in your Klaviyo data",
  steps: [
    { text: "Connect to Klaviyo", status: "done" },
    { text: "Load a week of emails", status: "running", run: "dag_1" },
    { text: "Build an emails table", status: "pending" },
  ],
};

it("shows a saved plan that names the long-running run that backed it", () => {
  const saved = JSON.stringify({ result: { ...plan, workRun: "r_1" } });
  expect(shownOf({ tool: PLAN }, [saved]).plan).toMatchObject(plan);
});
