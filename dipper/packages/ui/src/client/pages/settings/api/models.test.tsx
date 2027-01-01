// Settings' models: choosing one, what it costs, and what changes while chat is off.
import type { AiModelList, AiModelsInput, AiSettings } from "@dipper/core/browser";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { expect, it } from "bun:test";
import {
  AI_NEW,
  AI_SETTINGS,
  ANTHROPIC,
  FIREWORKS,
  GATEWAY,
  sampleAi,
  USAGE,
} from "../../../../../stories/sample-ai.ts";
import { MAYA, sampleApi } from "../../../../../stories/sample.ts";
import type { Api } from "../../../api.ts";
import { reportAnswered } from "../../../data/change-signal.ts";
import { ApiSettingsSection } from "./page.tsx";

const ROUTING = "Send simple questions to the fast model";
const READY: AiSettings = {
  ...AI_NEW,
  regular: { ...AI_NEW.regular, ready: true },
  providers: [ANTHROPIC, ...AI_NEW.providers.slice(1)],
};

/** Draws the page, and keeps each change to the models it asks for. */
function open(settings: AiSettings = AI_SETTINGS, more: Partial<Api> = {}): AiModelsInput[] {
  const changes: AiModelsInput[] = [];
  const sample = sampleApi({ ...sampleAi(settings), ...more });
  const api: Api = {
    ...sample,
    setAiModels: async (change) => {
      changes.push(change);
      return sample.setAiModels(change);
    },
  };
  render(<ApiSettingsSection api={api} session={MAYA} />);
  return changes;
}

const button = async (name: string | RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name });
const press = async (name: string | RegExp): Promise<void> => {
  fireEvent.click(await button(name));
};
const pick = async (name: RegExp): Promise<void> => {
  fireEvent.click(await screen.findByRole("option", { name }));
};
const search = (text: string): void => {
  fireEvent.change(screen.getByPlaceholderText(/^Search models/u), { target: { value: text } });
};
const priceField = (label: "Input" | "Output"): HTMLElement =>
  screen.getByLabelText(`${label} per million tokens`);
/** The focus is there, and hasn't been lost to the page's body. */
const focused = async (name: string | RegExp): Promise<void> => {
  await waitFor(async () => {
    expect(document.activeElement).toBe(await button(name));
  });
};

it("shows a price entered before to correct, then lists the new one", async () => {
  const changes = open();
  await press(/^Fast model:/u);
  await pick(/^Acme Small/u);
  expect(screen.getByText(/^Someone here entered this price\./u)).toBeTruthy();
  expect(priceField("Input")).toHaveProperty("value", "3000");
  fireEvent.change(priceField("Input"), { target: { value: "3" } });
  fireEvent.change(priceField("Output"), { target: { value: "6" } });
  await press("Use this model");
  await button("Fast model: Acme Small");
  expect(changes[0]?.fast?.details?.price).toEqual({ input: 3, output: 6 });
  await press(/^Regular model:/u);
  expect(
    await screen.findByRole("option", { name: /^Acme Small.*Input \$3.*Output \$6/u }),
  ).toBeTruthy();
});

it("keeps the focus on the page as buttons work and go away", async () => {
  open(READY);
  (await button("Turn on chat")).focus();
  await press("Turn on chat");
  await focused("Regular model: Claude Large");

  (await button("Try Claude Large")).focus();
  await press("Try Claude Large");
  await screen.findByText(/^Answered in/u);
  await focused("Try Claude Large");

  const routing = screen.getByRole("switch", { name: ROUTING });
  routing.focus();
  fireEvent.click(routing);
  await waitFor(() => {
    expect(routing.getAttribute("aria-checked")).toBe("true");
  });
  expect(document.activeElement).toBe(routing);

  const reset = await button("Use Dipper’s default");
  reset.focus();
  fireEvent.click(reset);
  await focused(/^Regular model:/u);
});

it("puts the focus back on the model's button once one is picked, and in the search on Back", async () => {
  open();
  await press("Regular model: Claude Large");
  await pick(/^Acme Coder/u);
  await press("Back to the models");
  expect(document.activeElement).toBe(screen.getByPlaceholderText(/^Search models/u));
  await pick(/^Claude Medium/u);
  await focused("Regular model: Claude Medium");
});

it("says when no model matches", async () => {
  open({ ...AI_SETTINGS, providers: [ANTHROPIC, FIREWORKS] });
  await press(/^Regular model:/u);
  await screen.findByRole("option", { name: /^Claude Medium/u });
  search("no such model");
  expect(await screen.findByText("No model matches that.")).toBeTruthy();
});

it("asks a provider that gave no list again when a picker opens again", async () => {
  const lists: AiModelList[] = [
    { provider: "anthropic", from: "dipper", problem: "Anthropic took too long.", models: [] },
    {
      provider: "anthropic",
      from: "provider",
      models: [
        {
          model: "anthropic/claude-new",
          name: "Claude New",
          contextWindow: null,
          maxOutput: null,
          images: null,
          reasoning: null,
          price: { input: 1, output: 2 },
          known: true,
        },
      ],
    },
  ];
  open(
    { ...AI_SETTINGS, providers: [ANTHROPIC] },
    {
      listAiModels: async () => {
        const next = lists.shift();
        return next === undefined
          ? Promise.reject(new Error("Asked too often."))
          : Promise.resolve(next);
      },
    },
  );
  await press(/^Regular model:/u);
  expect(await screen.findByText(/^Anthropic took too long\./u)).toBeTruthy();
  fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
  await press(/^Regular model:/u);
  expect(await screen.findByRole("option", { name: /^Claude New/u })).toBeTruthy();
  expect(lists).toEqual([]);
});

it("says at the top that the workspace's limit stopped Dipper, and leads to it", async () => {
  open(AI_SETTINGS, sampleAi(AI_SETTINGS, { ...USAGE, spentUsd: 150.35 }));
  expect(await screen.findByText(/^Dipper stopped answering: the workspace reached/u)).toBeTruthy();
  await press("Change the limit");
  expect(document.activeElement).toBe(screen.getByLabelText("Workspace limit, dollars a month"));
});

it("says it saves changes when the model whose price is corrected is already chosen", async () => {
  const small = {
    ...AI_SETTINGS.regular,
    model: "acme-gateway/acme-small",
    name: "Acme Small",
    price: { input: 3000, output: 6000 },
  };
  const changes = open({ ...AI_SETTINGS, regular: small });
  await press("Regular model: Acme Small");
  await pick(/^Acme Small/u);
  expect(screen.queryByRole("button", { name: "Use this model" })).toBeNull();
  fireEvent.change(priceField("Input"), { target: { value: "3" } });
  await press("Save changes");
  await waitFor(() => {
    expect(changes[0]?.regular?.details?.price).toEqual({ input: 3, output: 6000 });
  });
});

it("leads to choosing a model when another provider than the default's can answer", async () => {
  open({ ...AI_NEW, providers: [...AI_NEW.providers, GATEWAY] });
  expect(
    await screen.findByText(
      "Chat isn’t set up yet. Choose a regular model from Acme gateway to turn it on.",
    ),
  ).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Add Anthropic key" })).toBeNull();
  await press("Choose a model");
  await pick(/^Acme Coder/u);
  await press("Use this model");
  await button("Regular model: Acme Coder");
  expect(screen.queryByText(/^Chat isn’t set up/u)).toBeNull();
});

const LIMIT = "Workspace limit, dollars a month";
const saveLimit = async (amount: string): Promise<void> => {
  const field = await screen.findByLabelText(LIMIT);
  fireEvent.change(field, { target: { value: amount } });
  fireEvent.submit(field.closest("form") ?? document.body);
};
const limitShown = async (amount: string): Promise<void> => {
  expect(await screen.findByText("Workspace limit saved.")).toBeTruthy();
  await waitFor(() => {
    expect(screen.getByLabelText(LIMIT)).toHaveProperty("value", amount);
  });
};

it("shows a saved limit when the spend was read again before the save answered", async () => {
  const saved = Promise.withResolvers<undefined>();
  let usage = USAGE;
  open(AI_SETTINGS, {
    usageStatus: async () => Promise.resolve(usage),
    testAiModel: async (model) => {
      usage = { ...usage, spentUsd: 64 };
      return Promise.resolve({ model, ok: true, seconds: 1, costUsd: 1.5 });
    },
    setUsageLimits: async ({ workspaceUsd = null }) => {
      await saved.promise;
      usage = { ...usage, ceilingUsd: workspaceUsd };
      return usage;
    },
  });
  await saveLimit("999");
  await press("Try Claude Large");
  expect(await screen.findByText("$64.00")).toBeTruthy();
  saved.resolve(undefined);
  await limitShown("999");
});

it("reads the month's spend again after an answer in chat", async () => {
  let spentUsd = 62.5;
  open(AI_SETTINGS, { usageStatus: async () => Promise.resolve({ ...USAGE, spentUsd }) });
  expect(await screen.findByText("$62.50")).toBeTruthy();
  spentUsd = 64;
  act(reportAnswered);
  expect(await screen.findByText("$64.00", {}, { timeout: 3000 })).toBeTruthy();
});

const chatSwitch = async (): Promise<HTMLElement> =>
  screen.findByRole("switch", { name: "AI chat" });
const OFF_LINE = /^An admin turned AI chat off\./u;

it("asks before it turns chat off, naming what stops, and turns it on without asking", async () => {
  const changes = open();
  fireEvent.click(await chatSwitch());
  const dialog = within(await screen.findByRole("dialog", { name: "Turn AI chat off?" }));
  expect(dialog.getByText(/^Ask stops for everyone\./u)).toBeTruthy();
  expect(dialog.getByText("Routines and app summaries pause.")).toBeTruthy();
  expect(dialog.getByText(/^Conversations are kept/u)).toBeTruthy();
  fireEvent.click(dialog.getByRole("button", { name: "Cancel" }));
  expect(changes).toEqual([]);

  fireEvent.click(await chatSwitch());
  await press("Turn off");
  expect(await screen.findByText(OFF_LINE)).toBeTruthy();
  await waitFor(async () => {
    expect((await chatSwitch()).getAttribute("aria-checked")).toBe("false");
  });
  fireEvent.click(await chatSwitch());
  await waitFor(() => {
    expect(screen.queryByText(OFF_LINE)).toBeNull();
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(changes).toEqual([{ enabled: false }, { enabled: true }]);
});

it("says what is still missing when chat turned on again has no key", async () => {
  open({
    ...AI_SETTINGS,
    chat: "off",
    enabled: false,
    regular: { ...AI_SETTINGS.regular, ready: false },
    providers: [{ ...ANTHROPIC, key: { source: "none" } }, FIREWORKS],
  });
  await press("Turn on chat");
  expect(await screen.findByText(/^Chat can’t answer until Anthropic has a key\./u)).toBeTruthy();
  expect(screen.queryByText("Chat is on.")).toBeNull();
});

it("says what the switch does from where it is, and that a pinned model goes on", async () => {
  const pinnedModel = "openai/gpt-6.2-sol";
  open({ ...AI_SETTINGS, pinnedModel });
  expect(await screen.findByText(/^Turning it off stops Ask/u)).toBeTruthy();
  fireEvent.click(await chatSwitch());
  expect(await screen.findByText(/Once it’s started without that model:$/u)).toBeTruthy();
  await press("Turn off");
  expect(await screen.findByText(/^Chat still answers, because/u)).toBeTruthy();
});
