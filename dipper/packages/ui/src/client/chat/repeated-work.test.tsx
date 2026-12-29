import type { ConsentState } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { SAMPLE_SUGGESTION, sampleKnowledge } from "../../../stories/sample-knowledge.ts";
import { fakeApi } from "../../../test/client/fake-api.ts";
import type { Api } from "../api.ts";
import { RepeatedWork } from "./repeated-work.tsx";

const OFFER = "Want Dipper to point out work you repeat?";

const undecided = async (): Promise<ConsentState> =>
  Promise.resolve({
    ...(await sampleKnowledge.getConsent()),
    routineSuggestionsEnabled: false,
    routineSuggestionsDecidedAt: null,
  });

const off = async (): Promise<ConsentState> =>
  Promise.resolve({ ...(await sampleKnowledge.getConsent()), routineSuggestionsEnabled: false });

function show(api: Partial<Api>, chats: number) {
  const onSay = vi.fn();
  render(
    <RepeatedWork api={fakeApi({ ...sampleKnowledge, ...api })} chats={chats} onSay={onSay} />,
  );
  return onSay;
}

it("offers once, after a few chats, and goes away on a no", async () => {
  const setConsent = vi.fn(sampleKnowledge.setConsent);
  show({ getConsent: undecided, setConsent }, 5);
  expect(await screen.findByText(OFFER)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "No thanks" }));
  await waitFor(() => {
    expect(screen.queryByText(OFFER)).toBeNull();
  });
  expect(setConsent).toHaveBeenCalledWith({ routineSuggestions: false });
});

it.each([
  ["someone new", undecided, 2],
  ["someone who said no", off, 50],
])("shows %s nothing", async (_who, consent, chats) => {
  const getConsent = vi.fn(consent);
  const listSuggestions = vi.fn(sampleKnowledge.listSuggestions);
  show({ getConsent, listSuggestions }, chats);
  await waitFor(() => {
    expect(getConsent).toHaveBeenCalled();
  });
  expect(screen.queryByRole("region")).toBeNull();
  expect(listSuggestions).not.toHaveBeenCalled();
});

it("asks the chat to set up what the person takes, and doesn't suggest it again", async () => {
  const dismissSuggestion = vi.fn(sampleKnowledge.dismissSuggestion);
  const onSay = show({ dismissSuggestion }, 9);
  fireEvent.click(await screen.findByRole("button", { name: "Set up a routine" }));
  await waitFor(() => {
    expect(onSay).toHaveBeenCalledWith(expect.stringContaining("Returns check"));
  });
  expect(dismissSuggestion).toHaveBeenCalledWith(SAMPLE_SUGGESTION.patternKey, true);
});

it("does not show a suggestion that was already taken", async () => {
  const listSuggestions = vi.fn(async () =>
    Promise.resolve([{ ...SAMPLE_SUGGESTION, taken: true as const }]),
  );
  show({ listSuggestions }, 9);
  await waitFor(() => {
    expect(listSuggestions).toHaveBeenCalled();
  });
  expect(screen.queryByRole("region")).toBeNull();
});
