// A run's log is read forward from its start, up to a limit, so a very long one may not reach its end.
import { expect, it } from "bun:test";
import { startFakeDagster } from "./fake.ts";
import { dagsterRuns } from "./client.ts";

const EVENTS = Array.from({ length: 1000 }, (_, line) => ({
  __typename: "LogMessageEvent",
  message: `line ${String(line)}`,
  timestamp: "1795000000000",
}));

/** What Dipper reads of a log with this many pages. */
async function logOf(pages: number) {
  const fake = await startFakeDagster();
  let page = 0;
  fake.replyTo = () => {
    page += 1;
    const logsForRun = {
      __typename: "EventConnection",
      cursor: String(page),
      hasMore: page < pages,
      events: EVENTS,
    };
    return { body: { data: { logsForRun } } };
  };
  const log = await dagsterRuns(fake.url).logs("run", 2);
  fake.close();
  return log;
}

it("says when a log goes on past what Dipper read", async () => {
  expect(await logOf(21)).toMatchObject({ earlier: true, later: true });
});

it("reads a log that ends within the limit to its end", async () => {
  const log = await logOf(20);
  expect(log?.events.map(({ message }) => message)).toEqual(["line 998", "line 999"]);
  expect(log).not.toHaveProperty("later");
});
