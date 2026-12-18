import { setImmediate } from "node:timers/promises";
import { expect, it } from "bun:test";
import { rejectionOf } from "../../../scripts/test/rejection.ts";
import { inTurn } from "./in-turn.ts";

it("cancelling the last waiter doesn't let a retry pass a writer still booking usage", async () => {
  const hold = Promise.withResolvers<undefined>();
  const order: string[] = [];
  const first = inTurn("workspace", undefined, async () => {
    await hold.promise;
    order.push("booked");
  });
  const caller = new AbortController();
  const waiting = inTurn("workspace", caller.signal, async () =>
    Promise.resolve(order.push("cancelled")),
  );
  caller.abort();
  expect(await rejectionOf(waiting)).toMatchObject({ code: "upstream" });
  const retry = inTurn("workspace", undefined, async () => Promise.resolve(order.push("retry")));
  await setImmediate();
  hold.resolve(undefined);
  await Promise.all([first, retry]);
  expect(order).toEqual(["booked", "retry"]);
});
