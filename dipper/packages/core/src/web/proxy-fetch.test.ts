// What every request through the outbound proxy carries.
import { expect, it } from "bun:test";
import { sentHeaders } from "./proxy-fetch.ts";

const asked = (headers?: Record<string, string>): Request =>
  new Request("https://api.example/v1", headers === undefined ? {} : { headers });

it("says who Dipper is, since some APIs refuse a request that doesn't", () => {
  expect(sentHeaders(asked())["user-agent"]).toBe("Dipper");
  expect(sentHeaders(asked({ "User-Agent": "Acme reports" }))["user-agent"]).toBe("Acme reports");
});
