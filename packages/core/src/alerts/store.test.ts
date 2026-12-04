import { expect, it } from "vitest";
import { ALERT_ANSWERS, playAlerts } from "./scenario.ts";
import { memoryAlerts } from "./store.ts";

it("the alert store in memory answers the scenario", async () => {
  await expect(playAlerts(memoryAlerts())).resolves.toEqual(ALERT_ANSWERS);
});
