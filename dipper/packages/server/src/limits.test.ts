import { describe, expect, it } from "bun:test";
import { authAddress, linkCap, proxyHeaderOf } from "./limits.ts";

const HOUR = 60 * 60 * 1000;

const deliver = async (): Promise<void> => Promise.resolve();

describe("proxyHeaderOf", () => {
  it("reads one header, and only where a proxy serves a public address", () => {
    const publicUrl = "https://acme.example.com";
    expect(proxyHeaderOf({})).toBeUndefined();
    expect(proxyHeaderOf({ clientIpHeader: "cf-connecting-ip" })).toBeUndefined();
    expect(proxyHeaderOf({ publicUrl })).toBe("x-forwarded-for");
    expect(proxyHeaderOf({ publicUrl, clientIpHeader: "cf-connecting-ip" })).toBe(
      "cf-connecting-ip",
    );
  });
});

describe("authAddress", () => {
  it("reads a single forwarded IP only from a loopback peer", () => {
    const forwarded = "2001:db8::2";
    expect(authAddress("192.0.2.1", forwarded)).toBe("192.0.2.1");
    for (const remote of ["127.0.0.1", "::1", "::ffff:127.0.0.1"]) {
      expect(authAddress(remote, forwarded)).toBe(forwarded);
    }
  });

  it("uses the socket address when the proxy sends no single bare IP", () => {
    const remote = "::1";
    for (const forwarded of [undefined, ["192.0.2.9"], "192.0.2.9,", "fe80::1%en0"]) {
      expect(authAddress(remote, forwarded)).toBe(remote);
    }
  });
});

describe("linkCap", () => {
  it("allows up to the cap for one email in the window, in any case, then refuses", async () => {
    const send = linkCap(2, HOUR, () => 0);
    expect(await send("sam@acme.com", deliver)).toBe(true);
    expect(await send("Sam@Acme.com", deliver)).toBe(true);
    expect(await send("sam@acme.com", deliver)).toBe(false);
  });

  it("counts each email on its own", async () => {
    const send = linkCap(1, HOUR, () => 0);
    expect(await send("sam@acme.com", deliver)).toBe(true);
    expect(await send("maya@acme.com", deliver)).toBe(true);
  });

  it("allows another link once the earliest delivery leaves the window", async () => {
    let time = 0;
    const send = linkCap(1, HOUR, () => time);
    expect(await send("sam@acme.com", deliver)).toBe(true);
    time = HOUR - 1;
    expect(await send("sam@acme.com", deliver)).toBe(false);
    time = HOUR;
    expect(await send("sam@acme.com", deliver)).toBe(true);
  });
});
