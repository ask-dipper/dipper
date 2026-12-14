import { afterEach, beforeAll, expect, it, vi } from "bun:test";
import { cleanup, render, screen, fireEvent, waitFor } from "@testing-library/react";
import type { Suggestion } from "@dipper/core/browser";
import { ACME_METRICS } from "../../../stories/sample-metrics.ts";
import { loadMarkdown } from "../chat/messages.tsx";
import { MetricsProvider, metricsByName } from "../components/metric-card.tsx";
import { ReviewSuggestion, proposalApi } from "./suggestions.tsx";
import { blankNote } from "./editor.tsx";

beforeAll(loadMarkdown);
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

it("shows readable wording and the audience up front, then saves the original Markdown", async () => {
  const approve = vi.spyOn(proposalApi, "approve").mockResolvedValue();
  const proposed = {
    ...proposal.proposed,
    title: "Weekly sales reports",
    type: "Convention",
    home: "standalone",
    inclusion: "Always include",
    body: "**Sales:** Use [net revenue](metric:sales.net_revenue).\n\n**Finance:** Check refunds separately.",
  } satisfies Suggestion["proposed"];
  render(
    <MetricsProvider value={metricsByName(ACME_METRICS.metrics)}>
      <ReviewSuggestion
        item={{ ...proposal, proposed, audience: "Workspace", homeTitle: "Standalone" }}
      />
    </MetricsProvider>,
  );
  expect(screen.getByRole("heading", { name: proposed.title })).toBeTruthy();
  expect(screen.getByText(/Everyone in the workspace/)).toBeTruthy();
  expect(screen.getByText("Sales:").closest("p")?.textContent).toBe("Sales: Use net revenue.");
  expect(screen.getByRole("button", { name: "net revenue" })).toBeTruthy();
  expect(screen.getByText(/Check refunds separately/)).toBeTruthy();
  expect(document.body.textContent).not.toContain("metric:");
  expect(
    screen.getByRole("region", { name: "Suggested note" }).querySelector("summary"),
  ).toBeNull();
  expect(screen.queryByText(proposal.reason)).toBeNull();
  expect(screen.queryByText(proposal.source)).toBeNull();
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save note" }));
  expect((await screen.findByRole("status")).textContent).toContain("Note saved");
  expect(approve).toHaveBeenCalledWith({
    id: proposal.id,
    wording: proposed,
    audience: "Workspace",
  });
});

it("keeps a private note’s audience visible while editing and waits for an explicit save", async () => {
  const approve = vi.spyOn(proposalApi, "approve").mockResolvedValue();
  render(<ReviewSuggestion item={proposal} />);
  expect(screen.getByText(/Only you/)).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  expect(screen.getByText(/Only you/)).toBeTruthy();
  fireEvent.change(screen.getByLabelText("Markdown"), { target: { value: "Show local time." } });
  expect(approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Save edits" }));
  await waitFor(() => {
    expect(approve).toHaveBeenCalledWith({
      id: proposal.id,
      wording: { ...proposal.proposed, body: "Show local time." },
      audience: "Only you",
    });
  });
});

it("previews edits with the same metric cards and discards changes on cancel", () => {
  const approve = vi.spyOn(proposalApi, "approve").mockResolvedValue();
  render(
    <MetricsProvider value={metricsByName(ACME_METRICS.metrics)}>
      <ReviewSuggestion item={proposal} />
    </MetricsProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  fireEvent.change(screen.getByLabelText("Markdown"), {
    target: { value: "Show [net revenue](metric:sales.net_revenue) in UTC." },
  });
  fireEvent.click(screen.getByRole("button", { name: "Preview" }));
  expect(screen.getByRole("button", { name: "net revenue" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  expect(screen.getByText(proposal.proposed.body)).toBeTruthy();
  expect(approve).not.toHaveBeenCalled();
});

it("shows the proposed revision first and keeps the current version available for comparison", () => {
  const current = { ...proposal.proposed, title: "Time zone", body: "Use **ET**." };
  render(<ReviewSuggestion item={{ ...proposal, current }} />);
  expect(screen.getByText(proposal.proposed.body).closest("details")).toBeNull();
  const comparison = screen.getByText("View current note").closest("details");
  expect(comparison?.open).toBe(false);
  expect(screen.getByText(current.title).closest("details")).toBe(comparison);
  expect(screen.getByText("ET").closest("details")).toBe(comparison);
  expect(screen.getByRole("button", { name: "Save changes" })).toBeTruthy();
  fireEvent.click(screen.getByRole("button", { name: "Edit" }));
  const draft = screen.getByLabelText("Markdown");
  fireEvent.change(draft, { target: { value: "Use local time." } });
  fireEvent.click(screen.getByText("View current note"));
  expect(screen.getByText("ET")).toBeTruthy();
  expect(screen.getByDisplayValue("Use local time.")).toBe(draft);
});

it("allows dismissal but blocks approval of a stale proposal", async () => {
  const dismiss = vi.spyOn(proposalApi, "dismiss").mockResolvedValue();
  render(
    <ReviewSuggestion
      item={{ ...proposal, current: { ...proposal.proposed, body: "Use ET." }, conflict: true }}
    />,
  );
  expect(screen.getByRole("alert").textContent).toContain("changed");
  expect(screen.queryByRole("button", { name: /Save|Approve|Edit/ })).toBeNull();
  expect(screen.getByText("Use ET.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
  await waitFor(() => {
    expect(dismiss).toHaveBeenCalledWith(proposal.id);
  });
});
