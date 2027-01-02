// web.read's reader against the local stack's Smokescreen (compose.yaml). Inside the stack's
// network the names `cube` and `postgres` resolve to private addresses, as a public name pointed
// at an internal service would, so Smokescreen must refuse them after its DNS lookup.
import { describe, expect, it } from "bun:test";
import { rejectionOf } from "../../../../scripts/test/rejection.ts";
import { readTestStack } from "../config.ts";
import { proxyWebReader } from "./proxy-reader.ts";

const reader = proxyWebReader(readTestStack().outboundProxyUrl);

const refused = (url: string): string =>
  `Dipper doesn't read ${url}: it is a private or internal address.`;

describe("web.read through Smokescreen", () => {
  it.each([
    // Names that resolve to private addresses: the stack's own services.
    "http://cube:4000/cubejs-api/v1/meta",
    "https://cube:4000/",
    "http://postgres:5432/",
    // This machine, where Dagster listens, and the proxy's own loopback.
    "http://host.docker.internal:3001/",
    "http://localhost:4000/",
    "http://127.0.0.1:3001/",
    "https://127.0.0.1:3001/",
    "http://[::1]:4000/",
    // A cloud provider's metadata address, and a private network.
    "http://169.254.169.254/latest/meta-data/",
    "http://10.0.0.1/",
  ])("refuses %s", async (url) => {
    expect((await rejectionOf(reader.read(url))).message).toMatch(refused(new URL(url).href));
    expect((await rejectionOf(reader.picture(url, 1000))).message).toMatch(
      refused(new URL(url).href),
    );
  });
});
