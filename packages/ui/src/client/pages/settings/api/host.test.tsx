// The host's keys and the host's limit on the AI and API keys page: what an admin sees of them, and
// what only the host can change.
import type { AiSettings, UsageLimitsInput, UsageStatus } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  AI_ON_HOST,
  AI_SETTINGS,
  FIREWORKS,
  sampleAi,
  USAGE,
  USAGE_HOST_USED,
  USAGE_LOCKED,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import type { Api } from "../../../api.ts";
import { ApiSettingsSection } from "./page.tsx";

const WORKSPACE = "Workspace limit, dollars a month";
const STOPPED = "Dipper stopped answering: the AI your host pays for is used up for this month.";

function open(settings: AiSettings, usage: UsageStatus, more: Partial<Api> = {}): void {
  const api = sampleApi({ ...sampleAi(settings, usage), ...more });
  render(<ApiSettingsSection api={api} session={MAYA} />);
}

const button = async (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name });
const limits = async () => within(await screen.findByRole("region", { name: "Spending limits" }));
const type = async (label: string, value: string): Promise<HTMLElement> => {
  const field = await screen.findByLabelText(label);
  fireEvent.change(field, { target: { value } });
  return field;
};
/** The Save button beside a field. */
const save = (field: HTMLElement): HTMLElement =>
  within(field.closest("form") ?? document.body).getByRole("button", { name: "Save" });

it("shows a host's key as one only the host can change", async () => {
  open(AI_ON_HOST, USAGE);
  await button("Use your own key for Anthropic");
  for (const [card, name] of [
    ["AI providers", "Anthropic"],
    ["Jev", "TypeSafe"],
  ] as const) {
    const part = within(await screen.findByRole("region", { name: card }));
    expect(part.getAllByText("Your host’s key").length).toBeGreaterThan(0);
    expect(part.getAllByText("Only your host can change it").length).toBeGreaterThan(0);
    expect(part.getByRole("button", { name: `Use your own key for ${name}` })).toBeTruthy();
  }
  expect(screen.queryByRole("button", { name: "More for TypeSafe" })).toBeNull();
  fireEvent.keyDown(await button("More for Anthropic"), { key: "Enter" });
  await screen.findByRole("menuitem", { name: /^Change address/u });
  expect(screen.queryByRole("menuitem", { name: /^Remove key/u })).toBeNull();
});

it("shows what the host's keys cost against the host's limit, with nothing to edit", async () => {
  open(AI_ON_HOST, USAGE);
  const card = await limits();
  expect((await card.findByText("$12.40")).parentElement?.textContent).toBe("$12.40 of $50.00");
  expect(card.getByText("Limit set by your host")).toBeTruthy();
  const meter = card.getByRole("meter", { name: "Spent of your host’s limit" });
  expect(meter.getAttribute("aria-valuenow")).toBe("25");
  expect(card.getAllByRole("textbox")).toHaveLength(2);
});

it("shows only the amount where the host set no limit, and nothing without a host's key", async () => {
  open(AI_ON_HOST, { ...USAGE, host: { spentUsd: 12.4, limitUsd: null, used: false } });
  const card = await limits();
  expect((await card.findByText("$12.40")).parentElement?.textContent).toBe("$12.40");
  expect(card.queryByText("Limit set by your host")).toBeNull();
  expect(card.queryByRole("meter", { name: /host/u })).toBeNull();
  cleanup();
  open(AI_SETTINGS, { ...USAGE, host: null });
  expect(await screen.findByLabelText(WORKSPACE)).toBeTruthy();
  expect(screen.queryByText("On your host’s keys")).toBeNull();
});

it("leads from a used up host's limit to the admin's own key", async () => {
  open(AI_ON_HOST, USAGE_HOST_USED);
  expect(await screen.findByText(STOPPED)).toBeTruthy();
  expect((await limits()).getByText("Add your own key to keep going.")).toBeTruthy();
  fireEvent.click(await button("Use your own key"));
  const field = await type("Anthropic key", "sk-made-up-key-1234");
  fireEvent.submit(field);
  await waitFor(() => {
    expect(screen.queryByText(STOPPED)).toBeNull();
  });
});

it("doesn't say Dipper stopped while the regular model runs on the admin's own key", async () => {
  open(AI_SETTINGS, USAGE_HOST_USED);
  expect((await limits()).getByText("Add your own key to keep going.")).toBeTruthy();
  expect(screen.queryByText(STOPPED)).toBeNull();
  cleanup();
  const own = { ...FIREWORKS, key: { source: "saved" } } as const;
  const providers = AI_SETTINGS.providers.map((each) => (each.id === own.id ? own : each));
  open({ ...AI_SETTINGS, providers }, USAGE_HOST_USED);
  const card = await limits();
  expect(card.getByText("Used up.")).toBeTruthy();
  expect(card.queryByText("Add your own key to keep going.")).toBeNull();
});

it("names the workspace's limit before the host's when both are reached", async () => {
  open(AI_ON_HOST, { ...USAGE_HOST_USED, ceilingUsd: 60 });
  expect(
    await screen.findByText(/the workspace reached its limit for this month\.$/u),
  ).toBeTruthy();
  expect(screen.queryByText(STOPPED)).toBeNull();
  expect(await button("Change the limit")).toBeTruthy();
});

it("only lowers the workspace's limit while the host alone can raise it", async () => {
  const saved: UsageLimitsInput[] = [];
  open(AI_ON_HOST, USAGE_LOCKED, {
    setUsageLimits: async (change) => {
      saved.push(change);
      return Promise.resolve({ ...USAGE_LOCKED, ceilingUsd: 100 });
    },
  });
  const field = await screen.findByLabelText(WORKSPACE);
  expect(
    screen.getByText(
      "You can lower this. Only your host can raise it while Dipper runs on their key.",
    ),
  ).toBeTruthy();
  for (const value of ["200", ""]) {
    fireEvent.change(field, { target: { value } });
    expect(
      screen.getByText("Only your host can raise this. Add your own key to raise it yourself."),
    ).toBeTruthy();
    expect(save(field)).toHaveProperty("disabled", true);
    fireEvent.submit(field);
  }
  expect(saved).toEqual([]);
  fireEvent.change(field, { target: { value: "100" } });
  expect(screen.getByText("You can’t raise it again without your own key.")).toBeTruthy();
  fireEvent.click(save(field));
  await screen.findByText("Workspace limit saved.");
  expect(saved).toEqual([{ workspaceUsd: 100 }]);
});

it("says a lower limit both stops Dipper and can't be raised again", async () => {
  open(AI_ON_HOST, USAGE_LOCKED);
  await type(WORKSPACE, "60");
  expect(
    screen.getByText(
      "$62.50 is already spent, so this stops Dipper now. You can’t raise it again without your own key.",
    ),
  ).toBeTruthy();
});

it("lets a first workspace limit be set, and says that only the host can raise it after", async () => {
  open(AI_ON_HOST, { ...USAGE_LOCKED, ceilingUsd: null });
  const field = await type(WORKSPACE, "90");
  expect(screen.getByText("You can’t raise it again without your own key.")).toBeTruthy();
  expect(save(field)).toHaveProperty("disabled", false);
});

it("offers the admin's own key when a limit only the host can raise is reached", async () => {
  open(AI_ON_HOST, { ...USAGE_LOCKED, ceilingUsd: 60 });
  expect(
    await screen.findByText(
      "Dipper stopped answering: the workspace reached its limit for this month. Only your host can raise it while Dipper runs on their key.",
    ),
  ).toBeTruthy();
  fireEvent.click(await button("Use your own key"));
  expect(await screen.findByLabelText("Anthropic key")).toBeTruthy();
});

it("doesn't promise to keep answering past the host's limit", async () => {
  open(AI_ON_HOST, { ...USAGE, ceilingUsd: null });
  expect(
    await screen.findByText("No workspace limit. Your host’s limit still applies."),
  ).toBeTruthy();
});
