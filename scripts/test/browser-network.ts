import type { Page, Request } from "playwright";

// Keep the ephemeral server port for correlation, but not sign-in links or request bodies.
export function destinationOf(raw: string): string {
  const url = new URL(raw);
  return url.protocol === "http:" || url.protocol === "https:"
    ? url.origin + url.pathname
    : url.protocol;
}

interface RequestFailure {
  at: string;
  method: string;
  resource: string;
  destination: string;
  error: string;
}

export function failedRequest(
  request: Pick<Request, "method" | "resourceType" | "url" | "failure">,
): RequestFailure {
  return {
    at: new Date().toISOString(),
    method: request.method(),
    resource: request.resourceType(),
    destination: destinationOf(request.url()),
    error: request.failure()?.errorText ?? "unknown",
  };
}

// Log immediately: a navigation or locator timeout can prevent the final error assertion.
// Cancellations also occur during normal navigation, so keep diagnostics separate from assertions.
export function watchRequestFailures(page: Page): void {
  page.on("requestfailed", (request) => {
    console.warn("browser.requestfailed", JSON.stringify(failedRequest(request)));
  });
}
