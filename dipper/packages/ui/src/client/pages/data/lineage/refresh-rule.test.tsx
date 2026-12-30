// The rule under a model picked in Lineage's Refresh view: what it asks the command, what it shows
// of the answer, and that nothing here can save.
import type { RefreshPreview, RefreshRule } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { SAMPLE_BUILDS } from "../../../../../stories/sample-builds.ts";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import { SAMPLE_REFRESH } from "../../../../../stories/sample-refresh.ts";
import {
  AFTER_TOUCHPOINTS,
  SAMPLE_CHOICES,
  sampleRules,
} from "../../../../../stories/sample-rule.ts";
import { ApiError } from "../../../api.ts";
import { DAY_RANGE } from "./builds.ts";
import { LineageExplorer } from "./lineage-explorer.tsx";
import type { RulesApi } from "./refresh-rule.tsx";

beforeEach(() => {
  spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
});

afterEach(() => {
  mock.restore();
});

function open(more: Partial<RulesApi> = {}, card = /^fct_attribution, model/) {
  const previewRefreshRule = mock(sampleRules().previewRefreshRule);
  render(
    <LineageExplorer
      graph={SAMPLE_REFRESH}
      focusId="model:fct_attribution"
      clock={{ now: HEALTH_NOW, timezone: "America/New_York" }}
      builds={{
        load: { state: "loaded", value: SAMPLE_BUILDS },
        range: DAY_RANGE,
        setRange: mock(),
      }}
      rules={{ ...sampleRules(), previewRefreshRule, ...more }}
      initialShow="refresh"
      onFocusNode={mock()}
      onOpenNode={mock()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: card }));
  return { previewRefreshRule };
}

const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const part = async () => within(await screen.findByRole("region", { name: "What makes it due" }));
const askedFor = (asked: { mock: { calls: [string, RefreshRule][] } }): RefreshRule | undefined =>
  asked.mock.calls.at(-1)?.[1];

test("previews a rule on the load picked, and offers nothing to save", async () => {
  const { previewRefreshRule } = open();
  const rule = await part();
  expect(await rule.findByText("Preview only")).not.toBeNull();
  press("Try another rule");

  fireEvent.click(rule.getByLabelText(/^After the loads you pick/));
  expect(rule.getByText("Pick at least one load.")).not.toBeNull();
  // A load that never refreshes by itself can't be picked, and says why.
  expect(rule.getByLabelText<HTMLButtonElement>("Supplier costs").disabled).toBe(true);
  expect(rule.getByText(/has no schedule/)).not.toBeNull();
  fireEvent.click(rule.getByLabelText("Ad touchpoints"));
  press("See what would change");

  expect(await rule.findByText("After Ad touchpoints succeeds")).not.toBeNull();
  expect(askedFor(previewRefreshRule)).toEqual({ after: ["touchpoints_load"] });
  const changed = within(rule.getByRole("region", { name: "What would change" }));
  expect(changed.getByText("Two ages")).not.toBeNull();
  expect(changed.getByText("fct_attribution → Attribution → Growth")).not.toBeNull();
  expect(rule.getByText(/^This lists only what you can open/)).not.toBeNull();
  expect(rule.queryByRole("button", { name: /save|apply|turn on/i })).toBeNull();
});

test("a change to the form takes the old answer away, and Cancel keeps nothing", async () => {
  const { previewRefreshRule } = open();
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  fireEvent.click(rule.getByLabelText(/^At a time of day/));
  fireEvent.change(rule.getByLabelText("Time"), { target: { value: "7:30" } });
  expect(rule.getByText("Write the time as 06:00 or 18:30.")).not.toBeNull();
  fireEvent.change(rule.getByLabelText("Time"), { target: { value: "07:30" } });
  press("Sat");
  press("Sun");
  press("See what would change");
  await rule.findByRole("region", { name: "What would change" });
  expect(askedFor(previewRefreshRule)).toEqual({ at: "07:30", weekdays: [1, 2, 3, 4, 5] });

  fireEvent.change(rule.getByLabelText("Its data may be at most"), { target: { value: "12" } });
  expect(rule.queryByRole("region", { name: "What would change" })).toBeNull();
  press("See what would change");
  expect(await rule.findByText("Can’t be used")).not.toBeNull();

  press("Cancel");
  press("Try another rule");
  expect(rule.getByLabelText<HTMLInputElement>(/^After any load it reads/).checked).toBe(true);
  expect(previewRefreshRule).toHaveBeenCalledTimes(2);
});

test("an answer that comes after the form changed isn't shown", async () => {
  const answers: ((preview: RefreshPreview) => void)[] = [];
  open({
    previewRefreshRule: async () =>
      new Promise((resolve) => {
        answers.push(resolve);
      }),
  });
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  press("See what would change");
  fireEvent.click(rule.getByLabelText(/^At a time of day/));
  answers[0]?.(AFTER_TOUCHPOINTS);
  await waitFor(() => {
    expect(rule.getByRole("button", { name: "See what would change" })).not.toBeNull();
  });
  expect(rule.queryByText("After Ad touchpoints succeeds")).toBeNull();
});

test("asks how far an incremental model reads back, and says why another can't take a rule", async () => {
  open({
    getRefreshRule: async () =>
      Promise.resolve({
        ...SAMPLE_CHOICES,
        kind: "incremental",
        rule: { after: ["touchpoints_load"], rereadDays: 4 },
      }),
  });
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  expect(rule.getByLabelText<HTMLInputElement>("Each build reads again the last").value).toBe("4");
});

test("a view says why it takes no rule", async () => {
  open({
    getRefreshRule: async () =>
      Promise.resolve({ ...SAMPLE_CHOICES, kind: "view", problem: "It is a view." }),
  });
  expect(await (await part()).findByText("It is a view.")).not.toBeNull();
  expect(screen.queryByRole("button", { name: "Try another rule" })).toBeNull();
});

test("a load points at its own schedule", () => {
  open({}, /^Ad touchpoints, raw/);
  expect(screen.getByRole("link", { name: "Data health" }).getAttribute("href")).toBe(
    "/data-health",
  );
});

test("someone who may not set rules sees no rule", async () => {
  const forbidden = mock(async () =>
    Promise.reject(new ApiError("Ask a developer.", { code: "forbidden" })),
  );
  open({ getRefreshRule: forbidden });
  await waitFor(() => {
    expect(forbidden).toHaveBeenCalled();
    expect(screen.queryByRole("region", { name: "What makes it due" })).toBeNull();
  });
});

test("a load the model no longer reads can be taken out of its rule", async () => {
  const choices = { ...SAMPLE_CHOICES, rule: { after: ["gone_load"] } };
  const { previewRefreshRule } = open({ getRefreshRule: async () => Promise.resolve(choices) });
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  expect(rule.getByText(/^This model no longer reads it/)).not.toBeNull();
  fireEvent.click(rule.getByLabelText("gone_load"));
  fireEvent.click(rule.getByLabelText("Ad touchpoints"));
  press("See what would change");
  await waitFor(() => {
    expect(askedFor(previewRefreshRule)).toEqual({ after: ["touchpoints_load"] });
  });
});

test("says why there is no load to pick", async () => {
  open({ getRefreshRule: async () => Promise.resolve({ ...SAMPLE_CHOICES, loads: [] }) });
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  fireEvent.click(rule.getByLabelText(/^After the loads you pick/));
  expect(rule.getByText(/Check that Dagster is connected/)).not.toBeNull();
});

test("the keyboard goes into the form, and back to the button on Cancel", async () => {
  open();
  const rule = await part();
  await rule.findByText("Preview only");
  press("Try another rule");
  expect(document.activeElement).toBe(rule.getByLabelText(/^After any load it reads/));
  press("Cancel");
  expect(document.activeElement).toBe(rule.getByRole("button", { name: "Try another rule" }));
});
