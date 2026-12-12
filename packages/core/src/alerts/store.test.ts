import { expect, it } from "bun:test";
import { ALERT_ANSWERS, playAlerts } from "./scenario.ts";
import { memoryAlerts } from "./store.ts";

it("the alert store in memory answers the scenario", async () => {
  expect(await playAlerts(memoryAlerts())).toEqual(ALERT_ANSWERS);
});
