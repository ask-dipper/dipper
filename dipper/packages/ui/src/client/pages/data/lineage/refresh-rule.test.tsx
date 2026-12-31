// The rule under a model picked in Lineage's Refresh view: what it asks the command, what it shows
// of the answer, what saving does, and that a stack too old to hold a rule offers only a preview.
import type { RefreshPreview, RefreshRule } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import { SAMPLE_BUILDS } from "../../../../../stories/sample-builds.ts";
import { HEALTH_NOW } from "../../../../../stories/sample-health.ts";
import { SAMPLE_REFRESH } from "../../../../../stories/sample-refresh.ts";
import {
  AFTER_TOUCHPOINTS,
  PREVIEW_ONLY,
  SAMPLE_CHOICES,
  WAITING,
  sampleRules,
} from "../../../../../stories/sample-rule.ts";
import { ApiError } from "../../../api.ts";
import { DAY_RANGE } from "./builds.ts";
import { LineageExplorer } from "./lineage-explorer.tsx";
import type { RulesApi } from "./refresh-trial.tsx";

beforeEach(() => {
  spyOn(HTMLElement.prototype, "scrollIntoView").mockImplementation(() => undefined);
});

afterEach(() => {
  mock.restore();
});

function open(more: Partial<RulesApi> = {}, card = /^fct_attribution, model/) {
  const previewRefreshRule = mock(sampleRules().previewRefreshRule);
  const onRefresh = mock();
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
      onRefresh={onRefresh}
      onFocusNode={mock()}
      onOpenNode={mock()}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: card }));
  return { previewRefreshRule, onRefresh };
}

const CHANGE = "Change what makes it due";
const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const part = async () => within(await screen.findByRole("region", { name: "What makes it due" }));
const askedFor = (asked: { mock: { calls: [string, RefreshRule][] } }): RefreshRule | undefined =>
  asked.mock.calls.at(-1)?.[1];

test("previews a rule on the load picked, and says what it would change", async () => {
  const { previewRefreshRule } = open();
  const rule = await part();
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);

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
  expect(rule.getByText(/It starts no\s+build\./)).not.toBeNull();
});

async function askForTouchpoints(button = CHANGE) {
  const rule = await part();
  await rule.findByRole("button", { name: button });
  press(button);
  fireEvent.click(rule.getByLabelText(/^After the loads you pick/));
  fireEvent.click(rule.getByLabelText("Ad touchpoints"));
  press("See what would change");
  await rule.findByRole("region", { name: "What would change" });
  return rule;
}

test("saves the very version previewed, says so, and shows where the model stands", async () => {
  const sample = sampleRules();
  const applyRefreshRule = mock(sample.applyRefreshRule);
  const { onRefresh } = open({ ...sample, applyRefreshRule });
  const rule = await askForTouchpoints();
  press("Save this rule");

  expect(await rule.findByText(/^Saved\. fct_attribution is now: After Ad touchpoints/)).not.toBe(
    null,
  );
  expect(applyRefreshRule).toHaveBeenCalledWith(
    "model:fct_attribution",
    { after: ["touchpoints_load"] },
    AFTER_TOUCHPOINTS.version,
  );
  expect(onRefresh).toHaveBeenCalledTimes(1);
  expect(await rule.findByText("Waiting")).not.toBeNull();
  expect(rule.getByText(/last run failed, so it waits until one succeeds/)).not.toBeNull();

  // The way back takes one choice and one preview, as any other rule does.
  press(CHANGE);
  fireEvent.click(rule.getByLabelText(/^After any load it reads/));
  press("See what would change");
  fireEvent.click(await rule.findByRole("button", { name: "Return to Automatic" }));
  expect(await rule.findByText(/^Saved\. fct_attribution is now: Automatic/)).not.toBeNull();
  await waitFor(() => {
    expect(rule.queryByText("Waiting")).toBeNull();
  });
});

test("a rule the stack didn't take keeps the preview, and says why", async () => {
  open({
    applyRefreshRule: async () =>
      Promise.reject(new ApiError("Dipper put the rule back as it was.", { code: "upstream" })),
  });
  const rule = await askForTouchpoints();
  press("Save this rule");
  expect((await rule.findByRole("alert")).textContent).toBe("Dipper put the rule back as it was.");
  expect(rule.getByRole("button", { name: "Save this rule" })).not.toBeNull();
});

test("a stack that can't hold a rule offers a preview and nothing to save", async () => {
  open({
    getRefreshRule: async () => Promise.resolve({ ...SAMPLE_CHOICES, activation: PREVIEW_ONLY }),
    previewRefreshRule: async () =>
      Promise.resolve({ ...AFTER_TOUCHPOINTS, activation: PREVIEW_ONLY }),
  });
  const rule = await askForTouchpoints("Try another rule");
  expect(rule.getByText("Preview only")).not.toBeNull();
  expect(rule.getAllByText(/Update it, then save\./).length).toBeGreaterThan(0);
  expect(rule.queryByRole("button", { name: /save|apply|return/i })).toBeNull();
});

test("a change to the form takes the old answer away, and Cancel keeps nothing", async () => {
  const { previewRefreshRule } = open();
  const rule = await part();
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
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
  press(CHANGE);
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
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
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
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
  expect(rule.getByLabelText<HTMLInputElement>("Each build reads again the last").value).toBe("4");
});

test("a view says why it takes no rule", async () => {
  open({
    getRefreshRule: async () =>
      Promise.resolve({ ...SAMPLE_CHOICES, kind: "view", problem: "It is a view." }),
  });
  expect(await (await part()).findByText("It is a view.")).not.toBeNull();
  expect(screen.queryByRole("button", { name: CHANGE })).toBeNull();
});

test("a rule on a model that has since become a view can still be taken out", async () => {
  const rule = { after: ["touchpoints_load"] };
  open({
    getRefreshRule: async () =>
      Promise.resolve({ ...SAMPLE_CHOICES, rule, kind: "view", problem: "It is a view." }),
  });
  expect(await (await part()).findByRole("button", { name: CHANGE })).not.toBeNull();
});

test("a rule the running stack doesn't have can be applied again", async () => {
  const rule = { after: ["touchpoints_load"] };
  const standing = { ...WAITING, state: "not_held" as const };
  const applyRefreshRule = mock(async () => new Promise<never>(() => undefined));
  open({
    getRefreshRule: async () => Promise.resolve({ ...SAMPLE_CHOICES, rule, standing }),
    previewRefreshRule: async () => Promise.resolve({ ...AFTER_TOUCHPOINTS, changes: false }),
    applyRefreshRule,
  });
  const found = await part();
  await found.findByRole("button", { name: CHANGE });
  press(CHANGE);
  press("See what would change");
  fireEvent.click(await found.findByRole("button", { name: "Apply it again" }));

  // What is being saved can't change until that ends.
  expect(applyRefreshRule).toHaveBeenCalledTimes(1);
  expect(found.getByRole("group", { name: "Another rule" }).matches(":disabled")).toBe(true);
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
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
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
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
  fireEvent.click(rule.getByLabelText(/^After the loads you pick/));
  expect(rule.getByText(/Check that Dagster is connected/)).not.toBeNull();
});

test("the keyboard goes into the form, and back to the button on Cancel", async () => {
  open();
  const rule = await part();
  await rule.findByRole("button", { name: CHANGE });
  press(CHANGE);
  expect(document.activeElement).toBe(rule.getByLabelText(/^After any load it reads/));
  press("Cancel");
  expect(document.activeElement).toBe(rule.getByRole("button", { name: CHANGE }));
});
