/** A run that has not reached a final state yet. */
export const inFlight = (status: string | undefined): boolean =>
  status === "queued" || status === "running";
