import { expect, test } from "bun:test";
import { failedRequest } from "./browser-network.ts";

test("a failed browser request identifies the resource without credentials or query parameters", () => {
  const failure = failedRequest({
    url: () => "http://user:pass@127.0.0.1:4567/api/chat?token=private#fragment",
    method: () => "POST",
    resourceType: () => "fetch",
    failure: () => ({ errorText: "net::ERR_NETWORK_CHANGED" }),
  });
  expect(failure.at).toBe(new Date(failure.at).toISOString());
  expect(failure).toMatchObject({
    method: "POST",
    resource: "fetch",
    destination: "http://127.0.0.1:4567/api/chat",
    error: "net::ERR_NETWORK_CHANGED",
  });
});

test("non-HTTP resources never expose embedded data", () => {
  const failure = failedRequest({
    url: () => "data:text/plain,private",
    method: () => "GET",
    resourceType: () => "image",
    failure: () => null,
  });
  expect(failure.destination).toBe("data:");
  expect(failure.error).toBe("unknown");
});
