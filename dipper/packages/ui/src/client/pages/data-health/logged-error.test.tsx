// Why a failed run failed when Dagster gives no reason with it: the last error in its log, for the
// developers who may read one, and the chat only where there is one (concept/data-stack.md#runs).
import { expect, it } from "bun:test";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { OneRun, RunLog } from "@dipper/core/browser";
import { sampleApi } from "../../../../stories/sample.ts";
import { FAILED_PRODUCTS_RUN, getSampleRun } from "../../../../stories/sample-runs.ts";
import { HEALTH_NOW } from "../../../../stories/sample-health.ts";
import { PageChatProvider, type PageChat } from "../../page-chat.ts";
import { DataHealthPage } from "./data-health.tsx";

const line = (kind: string, level: string, message: string): RunLog["events"][number] => ({
  ...{ at: "2026-11-18T06:31:00.000Z", kind, level, message },
});
const DENIED = "Caught an error for the run. PermissionError: /data/keys is not readable.";
const LOG: RunLog = {
  events: [
    line("LogMessage", "ERROR", "An earlier error."),
    line("Engine", "ERROR", DENIED),
    line("RunFailure", "ERROR", "Execution of run failed."),
    line("Engine", "INFO", "Process exited."),
  ],
  earlier: false,
};
const chat: PageChat = {
  conversations: [],
  ask: () => undefined,
  open: () => undefined,
};

async function open(
  page: { runsLoads: boolean; chat?: PageChat; log?: RunLog | Error; reason?: string },
  read: string[] = [],
) {
  const getRun = async (id: string): Promise<OneRun> => {
    const { reason: _none, ...run } = await getSampleRun(id);
    return page.reason === undefined ? run : { ...run, reason: page.reason };
  };
  const runLog = async (id: string) => {
    read.push(id);
    const log = page.log ?? LOG;
    return log instanceof Error ? Promise.reject(log) : Promise.resolve(log);
  };
  render(
    <PageChatProvider value={page.chat}>
      <DataHealthPage
        api={sampleApi({ getRun, runLog })}
        now={HEALTH_NOW}
        runsLoads={page.runsLoads}
      />
    </PageChatProvider>,
  );
  const [bar] = await screen.findAllByRole("button", { name: /products.*failed/iu });
  if (bar === undefined) {
    throw new Error("The failed run isn't on the timeline.");
  }
  await act(async () => {
    fireEvent.click(bar);
    await Promise.resolve();
  });
  return read;
}

it("shows a developer the last error in the run's log, not Dagster's summary", async () => {
  const read = await open({ runsLoads: true, chat });
  expect(await screen.findByText(DENIED)).toBeTruthy();
  expect(read).toEqual([FAILED_PRODUCTS_RUN.id]);
});

it("still shows the run when its log can't be read", async () => {
  const read = await open({ runsLoads: true, chat, log: new Error("Dagster didn't answer.") });
  expect(await screen.findByText(/Ask Dipper in the chat/u)).toBeTruthy();
  expect(screen.queryByText(/Couldn’t read why/u)).toBeNull();
  expect(read).toEqual([FAILED_PRODUCTS_RUN.id]);
});

it("reads no log for a run that gives its reason", async () => {
  const read = await open({ runsLoads: true, reason: "Too many requests." });
  expect(await screen.findByText("Too many requests.")).toBeTruthy();
  expect(read).toEqual([]);
});

it("reads no log for someone who may not, and points to the chat only where it is on", async () => {
  const read = await open({ runsLoads: false });
  expect(await screen.findByText(/^It didn’t say why\. Ask a developer/u)).toBeTruthy();
  expect(screen.queryByText(/in the chat/u)).toBeNull();
  expect(read).toEqual([]);
});

it("points to the chat where it is on and the log holds no error", async () => {
  await open({ runsLoads: true, chat, log: { events: [], earlier: false } });
  expect(await screen.findByText(/Ask Dipper in the chat/u)).toBeTruthy();
});
