import { expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { doneLine, fakeSandbox } from "../sandbox/fake.ts";
import { calculate } from "./client.ts";
import { analysisFixture, requestOf } from "./fixtures.ts";
import type { StatisticsRequest } from "./schema.ts";

const body: StatisticsRequest = {
  method: "trend",
  value: "orders.count",
  rows: [{ "orders.count": 3 }],
};
const SAM = { owner: "sam@acme.com", signal: undefined };

it("sends the request inside the script, and reads the result back", async () => {
  const received: unknown[] = [];
  const sandbox = fakeSandbox(async (run) => {
    received.push(requestOf(await run.read()));
    run.write(doneLine({ answer: JSON.stringify(analysisFixture()) }));
  });
  expect(await calculate(sandbox, body, SAM)).toEqual(analysisFixture());
  expect(received).toEqual([body]);
});
it("stops a stalled run when its caller stops waiting", async () => {
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    await new Promise((resolve) => setTimeout(resolve, 1000));
  });
  expect(
    await rejectionOf(calculate(sandbox, body, { ...SAM, signal: AbortSignal.timeout(20) })),
  ).toMatchObject({
    code: "upstream",
    message: "Statistics stopped: the caller canceled.",
  });
  expect(sandbox.stops).toBe(1);
});
it("validates the result rather than trusting its JSON", async () => {
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    run.write(doneLine({ answer: '{"label":"Analysis","verdict":"all good"}' }));
  });
  expect(await rejectionOf(calculate(sandbox, body, SAM))).toMatchObject({
    code: "upstream",
    message: "Statistics returned an invalid result.",
  });
});
it("blames the input when the method refuses it", async () => {
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    run.write(doneLine({ answer: '{"error":"Invalid statistics input."}' }));
  });
  expect(await rejectionOf(calculate(sandbox, body, SAM))).toMatchObject({
    code: "invalid_input",
  });
});
it("passes on no traceback, which can quote the rows", async () => {
  const sandbox = fakeSandbox(async (run) => {
    await run.read();
    run.write(doneLine({ error: "Traceback: row secret-customer" }));
  });
  const failed = calculate(sandbox, body, SAM);
  expect(await rejectionOf(failed)).toMatchObject({
    code: "upstream",
    message: "The statistics calculation failed.",
  });
});
