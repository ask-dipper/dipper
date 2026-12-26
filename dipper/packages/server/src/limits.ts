// Better Auth limits requests per client address. linkCap limits successful or pending deliveries
// per recipient, whatever addresses ask for them.
import { BlockList, isIP } from "node:net";
import type { Config } from "@dipper/core";
import type { BetterAuthOptions } from "better-auth";

/** Better Auth reads only this header, which Dipper overwrites before passing it a request. */
export const AUTH_IP_HEADER = "x-dipper-auth-ip";

const loopback = new BlockList();
loopback.addSubnet("127.0.0.0", 8, "ipv4");
loopback.addAddress("::1", "ipv6");

/** The header to read a visitor's address from: none unless a proxy serves a public address. */
export const proxyHeaderOf = ({
  publicUrl,
  clientIpHeader = "x-forwarded-for",
}: Pick<Config, "publicUrl" | "clientIpHeader">): string | undefined =>
  publicUrl === undefined ? undefined : clientIpHeader;

/**
 * Use the socket address unless the configured same-machine proxy names a single IP.
 * That proxy must overwrite the header it does so in, not append to or pass through a caller's.
 */
export function authAddress(
  remote: string | undefined,
  forwarded: string | string[] | undefined,
): string | undefined {
  if (remote === undefined || typeof forwarded !== "string") {
    return remote;
  }
  const address = forwarded.trim();
  const family = remote.includes(":") ? "ipv6" : "ipv4";
  return loopback.check(remote, family) && !address.includes("%") && isIP(address) !== 0
    ? address
    : remote;
}

/** Better Auth's limits, on whatever NODE_ENV says. Counts start over when the server restarts. */
export const RATE_LIMIT = {
  enabled: true,
  storage: "memory",
  customRules: {
    "/sign-in/magic-link": { window: 60, max: 3 },
    // Asking for a code needs no sign-in, and adds a row until it expires.
    "/device/code": { window: 60, max: 10 },
    // The CLI asks every 5 seconds, so this leaves room for two at one address.
    "/device/token": { window: 60, max: 30 },
    "/device": { window: 60, max: 10 },
    "/device/approve": { window: 60, max: 10 },
    "/device/deny": { window: 60, max: 10 },
  },
} satisfies BetterAuthOptions["rateLimit"];

/** The most links one email gets in an hour. */
export const LINKS_PER_HOUR = 5;

/**
 * Delivers at most `max` links per email in `windowMs`, including links still going out.
 * If delivery fails, the caller gets the error and the slot is free again.
 */
export function linkCap(
  max: number,
  windowMs: number,
  now: () => number = Date.now,
): (email: string, deliver: () => Promise<void>) => Promise<boolean> {
  const deliveries = new Map<string, { sent: number[]; pending: number }>();
  return async (email, deliver) => {
    const key = email.toLowerCase();
    const time = now();
    const entry = deliveries.get(key) ?? { sent: [], pending: 0 };
    entry.sent = entry.sent.filter((at) => time - at < windowMs);
    if (entry.sent.length + entry.pending >= max) {
      return false;
    }
    deliveries.set(key, entry);
    entry.pending += 1;
    try {
      await deliver();
      entry.sent.push(now());
      return true;
    } finally {
      entry.pending -= 1;
      if (entry.pending === 0 && entry.sent.length === 0) {
        deliveries.delete(key);
      }
    }
  };
}
