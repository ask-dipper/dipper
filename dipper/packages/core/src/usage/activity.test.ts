import { expect, it } from "bun:test";
import { activityOrigin } from "./activity.ts";

it("one submit gets one opaque root, distinct from a second submit in the same chat", () => {
  const request = () =>
    activityOrigin({
      trigger: "human",
      executor: "agent",
      initiator: "li@acme.com",
    });
  const first = request();
  expect(request().rootId).not.toBe(first.rootId);
  expect(activityOrigin({ ...first, executor: "worker" })).toEqual({
    ...first,
    executor: "worker",
  });
});
