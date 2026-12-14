/** The host supplies elapsed time so late arrivals don't start a new ten-minute wait. */
export function maintenancePage(template: string, updating: boolean, elapsedMs: number): string {
  return template
    .replaceAll("{{heading}}", updating ? "Dipper is updating" : "Dipper will be back shortly")
    .replace(
      "{{detail}}",
      updating ? "Updates usually take 3–4 minutes." : "We’re restarting Dipper.",
    )
    .replace("{{remaining}}", String(Math.max(0, 600_000 - elapsedMs)));
}
