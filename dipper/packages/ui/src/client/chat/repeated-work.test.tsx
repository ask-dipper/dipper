import type { ConsentState } from "@dipper/core/browser";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { sampleKnowledge } from "../../../stories/sample-knowledge.ts";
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
  render(<RepeatedWork api={fakeApi({ ...sampleKnowledge, ...api })} chats={chats} />);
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

it("goes away on a yes, and leaves what is found to the Inbox", async () => {
  const setConsent = vi.fn(sampleKnowledge.setConsent);
  const inboxList = vi.fn(async () => Promise.resolve({ items: [], unread: 0 }));
  show({ getConsent: undecided, setConsent, inboxList }, 5);
  fireEvent.click(await screen.findByRole("button", { name: "Yes, point it out" }));
  await waitFor(() => {
    expect(screen.queryByRole("region")).toBeNull();
  });
  expect(setConsent).toHaveBeenCalledWith({ routineSuggestions: true });
  expect(inboxList).not.toHaveBeenCalled();
});

it.each([
  ["someone who said yes", sampleKnowledge.getConsent],
  ["someone who said no", off],
])("shows %s nothing", async (_who, consent) => {
  const getConsent = vi.fn(consent);
  show({ getConsent }, 50);
  await waitFor(() => {
    expect(getConsent).toHaveBeenCalled();
  });
  expect(screen.queryByRole("region")).toBeNull();
});

it("doesn't ask someone new", () => {
  const getConsent = vi.fn(undecided);
  show({ getConsent }, 2);
  expect(getConsent).not.toHaveBeenCalled();
  expect(screen.queryByRole("region")).toBeNull();
});
