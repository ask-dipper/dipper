import { expect, it } from "bun:test";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { WorkRun } from "@dipper/core/browser";
import { fakeApi } from "../../../../test/client/fake-api.ts";
import { RunPage } from "./run-page.tsx";

const RUN: WorkRun = {
  ...{ id: "r_1", task: "command:workflow.run", person: "maya@acme.com", stuck: false },
  ...{ createdAt: "2026-12-21T18:45:00.000Z", endedAt: null },
  title: "Customer groups",
  state: "waiting",
  steps: [
    { id: "customers", task: "command:query.run", state: "done", run: "r_1.customers" },
    { id: "extra", task: "command:query.run", state: "left_out" },
    {
      ...{ id: "tell_sam", task: "command:inbox.send", state: "waiting", run: "r_1.tell_sam" },
      ...{ asks: "Send it?", seen: "1" },
    },
    { id: "last", task: "function:workspace.sum", state: "not_started" },
  ],
};

function open(run: WorkRun, next: WorkRun = run) {
  const retried: string[] = [];
  const api = fakeApi({
    calendar: async () => Promise.resolve({ timezone: "America/New_York", weekStart: "monday" }),
    workGet: async () => Promise.resolve(run),
    workRetry: async (id) => {
      retried.push(id);
      return Promise.resolve(next);
    },
  });
  render(<RunPage api={api} id="r_1" />);
  return retried;
}

it("shows how each step stands, and links the one that asks to Inbox", async () => {
  open(RUN);
  expect(await screen.findByRole("heading", { name: "Customer groups" })).toBeDefined();
  expect(screen.getAllByRole("listitem").map(({ textContent }) => textContent)).toEqual([
    "Customersquery.runDone",
    "Extraquery.runLeft out",
    "Tell saminbox.sendWaits for your answerRead and answer it in Inbox",
    "Lastworkspace.sumNot started",
  ]);
  const link = screen.getByRole("link", { name: "Read and answer it in Inbox" });
  expect(link.getAttribute("href")).toBe("/inbox/workflow-r_1");
  expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
});

it("says why a step failed, and tries again from there", async () => {
  const steps: WorkRun["steps"] = [
    { id: "customers", task: "command:query.run", state: "failed", error: "Cube is down." },
  ];
  const done: WorkRun = { ...RUN, state: "done", steps: [], result: { customers: 12 } };
  const retried = open({ ...RUN, state: "failed", steps, error: "customers: Cube is down." }, done);
  expect(await screen.findByText("Cube is down.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Try again" }));
  expect(await screen.findByText("Customers: 12")).toBeDefined();
  await waitFor(() => {
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });
  expect(retried).toEqual(["r_1"]);
});
