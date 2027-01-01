// The host's keys and the host's limit on the AI and API keys page: what an admin sees of them, and
// what only the host can change.
import type { AiSettings, UsageStatus } from "@dipper/core/browser";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  AI_ON_HOST,
  AI_SETTINGS,
  FIREWORKS,
  sampleAi,
  USAGE_HOST_USED,
  USAGE_LOCKED,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import type { Api } from "../../../api.ts";
import { ApiSettingsSection } from "./page.tsx";

const STOPPED = "Dipper stopped answering: the AI your host pays for is used up for this month.";

function open(settings: AiSettings, usage: UsageStatus, more: Partial<Api> = {}): void {
  const api = sampleApi({ ...sampleAi(settings, usage), ...more });
  render(<ApiSettingsSection api={api} session={MAYA} />);
}

const button = async (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name });
const limits = async () => within(await screen.findByRole("region", { name: "Spending limits" }));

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
