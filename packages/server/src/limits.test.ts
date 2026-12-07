import { describe, expect, it } from "vitest";
import { authAddress, linkCap } from "./limits.ts";

const HOUR = 60 * 60 * 1000;

const deliver = async (): Promise<void> => Promise.resolve();

describe("authAddress", () => {
  it("reads a single forwarded IP only from a configured loopback peer", () => {
    const forwarded = "2001:db8::2";
    expect(authAddress("192.0.2.1", forwarded, true)).toBe("192.0.2.1");
    expect(authAddress("127.0.0.1", forwarded, false)).toBe("127.0.0.1");
    for (const remote of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(authAddress(remote, forwarded, true)).toBe(forwarded);
    }
  });

  it("uses the socket address when the proxy sends no single bare IP", () => {
    const remote = "::1";
    for (const forwarded of [undefined, ["192.0.2.9"], "192.0.2.9,", "fe80::1%en0"]) {
      expect(authAddress(remote, forwarded, true)).toBe(remote);
    }
  });
});

describe("linkCap", () => {
  it("allows up to the cap for one email in the window, in any case, then refuses", async () => {
    const send = linkCap(2, HOUR, () => 0);
    await expect(send("sam@acme.com", deliver)).resolves.toBe(true);
    await expect(send("Sam@Acme.com", deliver)).resolves.toBe(true);
    await expect(send("sam@acme.com", deliver)).resolves.toBe(false);
  });

  it("counts each email on its own", async () => {
    const send = linkCap(1, HOUR, () => 0);
    await expect(send("sam@acme.com", deliver)).resolves.toBe(true);
    await expect(send("maya@acme.com", deliver)).resolves.toBe(true);
  });

  it("allows another link once the earliest delivery leaves the window", async () => {
    let time = 0;
    const send = linkCap(1, HOUR, () => time);
    await expect(send("sam@acme.com", deliver)).resolves.toBe(true);
    time = HOUR - 1;
    await expect(send("sam@acme.com", deliver)).resolves.toBe(false);
    time = HOUR;
    await expect(send("sam@acme.com", deliver)).resolves.toBe(true);
  });
});
