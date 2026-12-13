// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Suggestion } from "@dipper/core/browser";
import { ReviewSuggestion, proposalApi } from "./suggestions.tsx";
import { blankNote } from "./editor.tsx";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const proposal: Suggestion = {
  id: "suggestion:example",
  source: "Your last report",
  reason: "Requested time zone",
  at: "2026-01-01",
  audience: "Only you",
  homeTitle: "Personal",
  conflict: false,
  proposed: { ...blankNote(), title: "Report time", type: "Preference", body: "Show UTC." },
};
it("presents the source, audience and review policy and submits only a deliberate edited approval", async () => {
  const approve = vi.spyOn(proposalApi, "approve").mockResolvedValue();
  render(<ReviewSuggestion item={proposal} />);
  expect(screen.getByText(/Your last report/)).toBeDefined();
  expect(screen.getByText(/Only you/)).toBeDefined();
  expect(screen.getByText(/90 days/)).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Markdown"), { target: { value: "Show local time." } });
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Approve edits" }));
  await waitFor(() => {
    expect(approve).toHaveBeenCalledWith({
      id: proposal.id,
      wording: { ...proposal.proposed, body: "Show local time." },
      audience: "Only you",
    });
  });
});
it("allows dismissal but blocks approval of a stale proposal", async () => {
  const dismiss = vi.spyOn(proposalApi, "dismiss").mockResolvedValue();
  render(
    <ReviewSuggestion
      item={{ ...proposal, current: { ...proposal.proposed, body: "Use ET." }, conflict: true }}
    />,
  );
  expect(screen.queryByRole("button", { name: "Approve" })).toBeNull();
  expect(screen.getByText("Use ET.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => {
    expect(dismiss).toHaveBeenCalledWith(proposal.id);
  });
});
