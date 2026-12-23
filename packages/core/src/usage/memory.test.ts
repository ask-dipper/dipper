// The usage ledger in memory answers the scenario as the one in Postgres does (db/sql.stack.test.ts).
import { expect, it } from "bun:test";
import { LEDGER_ANSWERS, playLedger } from "./ledger-scenario.ts";
import { memoryLedger } from "./memory.ts";

it("adds up spend by person, conversation, and the host's keys", async () => {
  expect(await playLedger(memoryLedger())).toEqual(LEDGER_ANSWERS);
});
