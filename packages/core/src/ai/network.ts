// Which addresses an AI provider an admin adds may have. The server can reach things a browser
// can't, such as a cloud's metadata service, so a public name may never lead to a private address
// unless whoever hosts Dipper allows that name. guarded-fetch.ts applies these rules to each
// address as it connects, and base-url.ts to an address as a person types it.
import { isIP } from "node:net";

/** What the host lets AI requests reach beside the public internet (config.ts). */
export interface AiNetwork {
  /** Host names and IP addresses on the private network that a provider may have. */
  readonly privateHosts: readonly string[];
  /** Dipper runs on a developer's own machine, so loopback and private addresses are fine. */
  readonly local: boolean;
}

/** Only the public internet, which is all a hosted Dipper reaches unless its host says more. */
export const PUBLIC_ONLY: AiNetwork = { privateHosts: [], local: false };

/**
 * public: anyone can reach it. private: only this machine or its network can, so the host must
 * allow it. never: no provider lives there, and a cloud's metadata service may.
 */
export type AddressKind = "public" | "private" | "never";

type Bytes = readonly number[];

interface Range {
  readonly bytes: Bytes;
  readonly bits: number;
}

function ipv4Bytes(address: string): Bytes {
  return address.split(".").map(Number);
}

function groupBytes(groups: string): number[] {
  return groups === ""
    ? []
    : groups.split(":").flatMap((group) => {
        const value = Number.parseInt(group, 16);
        return [value >> 8, value & 0xff];
      });
}

/** An IPv6 address's 16 bytes. URL writes every spelling of one in the same short form. */
function ipv6Bytes(address: string): Bytes {
  const zoneless = address.split("%")[0] ?? address;
  const short = new URL(`http://[${zoneless}]/`).hostname.slice(1, -1);
  const [head = "", tail = ""] = short.split("::");
  const first = groupBytes(head);
  const last = groupBytes(tail);
  return [...first, ...Array<number>(16 - first.length - last.length).fill(0), ...last];
}

const ranges = (cidrs: readonly string[], bytesOf: (address: string) => Bytes): Range[] =>
  cidrs.map((cidr) => {
    const [address = "", bits] = cidr.split("/");
    return { bytes: bytesOf(address), bits: Number(bits) };
  });

function within(address: Bytes, range: Range): boolean {
  return range.bytes.every((byte, index) => {
    const bits = Math.min(8, Math.max(0, range.bits - index * 8));
    const mask = (0xff << (8 - bits)) & 0xff;
    return ((address[index] ?? 0) & mask) === (byte & mask);
  });
}

const inAny = (address: Bytes, all: readonly Range[]): boolean =>
  all.some((range) => within(address, range));

/** "This network", link-local, where clouds keep metadata, multicast, and reserved addresses. */
const NEVER_4 = ranges(
  [
    "0.0.0.0/8",
    "169.254.0.0/16",
    "192.0.0.0/24",
    "192.88.99.0/24",
    "224.0.0.0/4",
    "240.0.0.0/4",
    // Metadata and host services that Alibaba Cloud and Azure keep outside link-local.
    "100.100.100.200/32",
    "168.63.129.16/32",
  ],
  ipv4Bytes,
);

const PRIVATE_4 = ranges(
  [
    "10.0.0.0/8",
    "100.64.0.0/10",
    "127.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "198.18.0.0/15",
  ],
  ipv4Bytes,
);

/** Teredo, and AWS's own services on IPv6, metadata among them. */
const NEVER_6 = ranges(["2001::/32", "fd00:ec2::/32"], ipv6Bytes);
const PRIVATE_6 = ranges(["::1/128", "fc00::/7"], ipv6Bytes);
const PUBLIC_6 = ranges(["2000::/3"], ipv6Bytes);

/** IPv6 ranges that carry an IPv4 address, and the byte it starts at. */
const CARRIERS = [
  // Mapped, translated, and compatible addresses.
  ["::ffff:0:0/96", 12],
  ["::ffff:0:0:0/96", 12],
  ["::/96", 12],
  // NAT64 and 6to4.
  ["64:ff9b::/96", 12],
  ["2002::/16", 2],
] as const;

const carriers = CARRIERS.map(([cidr, at]) => ({ ranges: ranges([cidr], ipv6Bytes), at }));

function ipv4Kind(address: Bytes): AddressKind {
  if (inAny(address, NEVER_4)) {
    return "never";
  }
  return inAny(address, PRIVATE_4) ? "private" : "public";
}

function ipv6Kind(address: Bytes): AddressKind {
  if (inAny(address, NEVER_6)) {
    return "never";
  }
  if (inAny(address, PRIVATE_6)) {
    return "private";
  }
  const carrier = carriers.find((each) => inAny(address, each.ranges));
  if (carrier !== undefined) {
    return ipv4Kind(address.slice(carrier.at, carrier.at + 4));
  }
  return inAny(address, PUBLIC_6) ? "public" : "never";
}

/** What kind of address this is. Anything that isn't an IP address is never reached. */
export function addressKind(address: string): AddressKind {
  switch (isIP(address)) {
    case 4:
      return ipv4Kind(ipv4Bytes(address));
    case 6:
      return ipv6Kind(ipv6Bytes(address));
    default:
      return "never";
  }
}

/** A URL's host as a resolver takes it: an IPv6 address without brackets, a name without its dot. */
export function hostOf(url: URL): string {
  return url.hostname.replace(/^\[|\]$/gu, "").replace(/\.$/u, "");
}

/** The host as the URL parser writes it, so one written another way still matches. */
function sameSpelling(host: string): string {
  const bare = host.replace(/^\[|\]$/gu, "");
  const url = URL.parse(isIP(bare) === 6 ? `http://[${bare}]/` : `http://${bare}/`);
  return url === null ? "" : hostOf(url);
}

/** Whether the host may have a private address, and so may use http. */
export function mayBePrivate(host: string, network: AiNetwork): boolean {
  return network.local || network.privateHosts.some((each) => sameSpelling(each) === host);
}

const LOCAL_NAME = /(?:^|\.)localhost$/u;

/** What the host is before anything looks it up, or undefined for a name that must be looked up. */
export function hostKind(host: string): AddressKind | undefined {
  if (isIP(host) !== 0) {
    return addressKind(host);
  }
  return LOCAL_NAME.test(host) ? "private" : undefined;
}
