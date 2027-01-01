// Reads what `dipper host setup` was asked for, and checks it before anything changes.
import { parseArgs } from "node:util";
import { isTimeZone } from "@dipper/core";
import type { SnowflakeNames } from "./layout.ts";

export const USAGE = `Usage: sudo pnpm dipper host setup <client> --timezone <IANA zone> --admin <email> --sign-in <file>
       --snowflake <file> [--url <https address> [--tunnel <file>]] [--copy-to <file>] [--offset <1-99>]
       [--admin-role viewer|editor|developer] [--dry-run]

  --sign-in <file>  a private file with DIPPER_GOOGLE_CLIENT_ID and DIPPER_GOOGLE_CLIENT_SECRET,
                    or DIPPER_POSTMARK_TOKEN and DIPPER_EMAIL_FROM, one NAME=value on each line
  --snowflake <file>
                    a private file with the client's Snowflake, one NAME=value on each line:
                    SNOWFLAKE_ACCOUNT, SNOWFLAKE_DATABASE and SNOWFLAKE_WAREHOUSE; the login that loads,
                    SNOWFLAKE_USER, SNOWFLAKE_ROLE and SNOWFLAKE_PRIVATE_KEY_BASE64; and the one that can
                    only read, SNOWFLAKE_READER_USER, SNOWFLAKE_READER_ROLE and
                    SNOWFLAKE_READER_PRIVATE_KEY_BASE64. Each key is its PEM file in base64.
  --url <address>   where people sign in, when a proxy or tunnel of yours serves it. Left out, this
                    machine's Tailscale serves it to your tailnet.
  --tunnel <file>   a private file with only a Cloudflare Tunnel's token, to serve --url through it
  --copy-to <file>  a private file that says where each night's encrypted copy goes: RESTIC_REPOSITORY and
                    RESTIC_PASSWORD, and AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY for a bucket.
                    Keep the password elsewhere too: nobody can open the copies without it.
  --dry-run         say what it would do, and change nothing

The first run needs the time zone, admin, sign-in file and Snowflake file. A later one needs only the client's name:
it carries on after a failure, or starts the versions the client's repo now pins.`;

/** What the command line says. The rest is worked out on the machine, or kept from an earlier run. */
export interface Asked {
  readonly client: string;
  readonly timezone: string | undefined;
  readonly admin: string | undefined;
  readonly adminRole: string | undefined;
  readonly offset: number | undefined;
  readonly url: string | undefined;
  readonly signIn: string | undefined;
  readonly snowflake: string | undefined;
  readonly copyTo: string | undefined;
  readonly tunnel: string | undefined;
  readonly dryRun: boolean;
}

// It names a Linux account, its /srv folder, services and containers.
const NAME = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/u;
const LONGEST_NAME = 24;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

function httpsOrigin(text: string): string | undefined {
  const url = URL.canParse(text) ? new URL(text) : undefined;
  const bare = url?.protocol === "https:" && url.username === "" && url.password === "";
  return bare && (text === url.origin || text === `${url.origin}/`) ? url.origin : undefined;
}

/** Every option is text here, so the checks below can say what is wrong with each. */
function parse(args: readonly string[]) {
  return parseArgs({
    args: [...args],
    allowPositionals: true,
    options: {
      timezone: { type: "string" },
      admin: { type: "string" },
      "admin-role": { type: "string" },
      offset: { type: "string" },
      url: { type: "string" },
      "sign-in": { type: "string" },
      snowflake: { type: "string" },
      "copy-to": { type: "string" },
      tunnel: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
}
type Values = ReturnType<typeof parse>["values"];

const goodName = (client: string): boolean => NAME.test(client) && client.length <= LONGEST_NAME;

/** The first thing wrong with what was asked, or undefined. */
function problemWith(client: string, values: Values): string | undefined {
  const { timezone, admin, offset, url } = values;
  const role = values["admin-role"];
  const checks: readonly (readonly [boolean, string])[] = [
    [
      goodName(client),
      `Name the client in lowercase with dashes, up to ${String(LONGEST_NAME)} characters, such as beta-blankets.`,
    ],
    [
      timezone === undefined || isTimeZone(timezone),
      "Give --timezone an IANA time zone, such as America/Los_Angeles.",
    ],
    [admin === undefined || EMAIL.test(admin), "Give --admin the first admin's email."],
    [
      role === undefined || ["viewer", "editor", "developer"].includes(role),
      "Give --admin-role viewer, editor, or developer.",
    ],
    [offset === undefined || /^[1-9][0-9]?$/u.test(offset), "Give --offset a number from 1 to 99."],
    [
      url === undefined || httpsOrigin(url) !== undefined,
      "Give --url an https address with no path, such as https://beta.example.com.",
    ],
    [values["sign-in"] !== "", "Give --sign-in the file with the sign-in settings."],
    [values.snowflake !== "", "Give --snowflake the file with the Snowflake settings."],
    [values.tunnel !== "", "Give --tunnel the file with the tunnel's token."],
    [values["copy-to"] !== "", "Give --copy-to the file that says where the copies go."],
  ];
  return checks.find(([good]) => !good)?.[1];
}

/** What was asked for, or why it can't be used. */
export function askedFrom(args: readonly string[]): Asked | string {
  let parsed;
  try {
    parsed = parse(args);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  const { values, positionals } = parsed;
  const [client] = positionals;
  if (client === undefined || positionals.length > 1) {
    return "Name one client.";
  }
  const problem = problemWith(client, values);
  if (problem !== undefined) {
    return problem;
  }
  const { timezone, admin, offset, url } = values;
  return {
    client,
    timezone,
    admin,
    adminRole: values["admin-role"],
    offset: offset === undefined ? undefined : Number(offset),
    url: url === undefined ? undefined : httpsOrigin(url),
    signIn: values["sign-in"],
    snowflake: values.snowflake,
    copyTo: values["copy-to"],
    tunnel: values.tunnel,
    dryRun: values["dry-run"],
  };
}

const SIGN_IN = [
  ["DIPPER_GOOGLE_CLIENT_ID", "DIPPER_GOOGLE_CLIENT_SECRET"],
  ["DIPPER_POSTMARK_TOKEN", "DIPPER_EMAIL_FROM"],
] as const;
export const SIGN_IN_NAMES: readonly string[] = SIGN_IN.flat();

/**
 * The NAME=value lines of a private file, or why they can't be used. No message holds a value.
 * Settings setup makes itself, and any it doesn't know, are refused, so none is dropped without a word.
 */
function linesOf(text: string, what: string, allowed: readonly string[]) {
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !line.startsWith("#"));
  const names = lines.map((line) => /^([A-Z0-9_]+)=.+$/u.exec(line)?.[1]);
  return names.some((name) => name === undefined || !allowed.includes(name))
    ? `The ${what} file may hold only ${allowed.join(", ")}, each with a value.`
    : { lines, names };
}

export type Lines = { readonly lines: readonly string[] } | string;

export function signInFrom(text: string): Lines {
  const found = linesOf(text, "sign-in", SIGN_IN_NAMES);
  if (typeof found === "string") {
    return found;
  }
  const { lines, names } = found;
  const halves = SIGN_IN.map((pair) => pair.filter((name) => names.includes(name)).length);
  return halves.includes(1) || !halves.includes(2)
    ? "The sign-in file needs Google's client ID and secret, or Postmark's token and sender."
    : { lines };
}

const SNOWFLAKE_NAMES = [
  "SNOWFLAKE_ACCOUNT",
  "SNOWFLAKE_DATABASE",
  "SNOWFLAKE_WAREHOUSE",
  "SNOWFLAKE_USER",
  "SNOWFLAKE_ROLE",
  "SNOWFLAKE_READER_USER",
  "SNOWFLAKE_READER_ROLE",
] as const;
const SNOWFLAKE_KEYS = [
  "SNOWFLAKE_PRIVATE_KEY_BASE64",
  "SNOWFLAKE_READER_PRIVATE_KEY_BASE64",
] as const;

/** The client's Snowflake: its names, and the private key of each of its two logins. */
export interface Snowflake {
  readonly names: SnowflakeNames;
  /** The loading login's key file. */
  readonly loadKey: string;
  /** The reading login's key file in base64, as Cube's settings hold it. */
  readonly readerKey: string;
}

const pemIn = (base64: string): string => Buffer.from(base64, "base64").toString("utf8");

export function snowflakeFrom(text: string): Snowflake | string {
  const found = linesOf(text, "Snowflake", [...SNOWFLAKE_NAMES, ...SNOWFLAKE_KEYS]);
  if (typeof found === "string") {
    return found;
  }
  const values = new Map(
    found.lines.map((line) => [
      line.slice(0, line.indexOf("=")),
      line.slice(line.indexOf("=") + 1),
    ]),
  );
  const of = (name: (typeof SNOWFLAKE_NAMES | typeof SNOWFLAKE_KEYS)[number]): string =>
    values.get(name) ?? "";
  const absent = [...SNOWFLAKE_NAMES, ...SNOWFLAKE_KEYS].filter((name) => of(name) === "");
  if (absent.length > 0) {
    return `The Snowflake file needs ${absent.join(" and ")}.`;
  }
  // They go in settings files as they are, where a space or a quote would change their meaning.
  const odd = SNOWFLAKE_NAMES.find((name) => !/^[\w.@$-]+$/u.test(of(name)));
  if (odd !== undefined) {
    return `${odd} in the Snowflake file must be a plain name, with no quotes or spaces.`;
  }
  const unread = SNOWFLAKE_KEYS.find((name) => !pemIn(of(name)).includes("PRIVATE KEY-----"));
  if (unread !== undefined) {
    return `${unread} in the Snowflake file must be a private key's PEM file in base64, on one line.`;
  }
  if (of("SNOWFLAKE_USER") === of("SNOWFLAKE_READER_USER")) {
    return "The Snowflake file must name two users, so Cube reads with one that can't write.";
  }
  return {
    names: {
      account: of("SNOWFLAKE_ACCOUNT"),
      database: of("SNOWFLAKE_DATABASE"),
      warehouse: of("SNOWFLAKE_WAREHOUSE"),
      user: of("SNOWFLAKE_USER"),
      role: of("SNOWFLAKE_ROLE"),
      readerUser: of("SNOWFLAKE_READER_USER"),
      readerRole: of("SNOWFLAKE_READER_ROLE"),
    },
    loadKey: pemIn(of("SNOWFLAKE_PRIVATE_KEY_BASE64")),
    readerKey: of("SNOWFLAKE_READER_PRIVATE_KEY_BASE64"),
  };
}

const COPY_NAMES = [
  "RESTIC_REPOSITORY",
  "RESTIC_PASSWORD",
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
];

/** Where a client's copies go, and what opens them. */
export function copyToFrom(text: string): Lines {
  const found = linesOf(text, "copy", COPY_NAMES);
  if (typeof found === "string") {
    return found;
  }
  const needed = COPY_NAMES.slice(0, found.lines.some((line) => line.includes("=s3:")) ? 4 : 2);
  const absent = needed.filter((name) => !found.names.includes(name));
  return absent.length > 0
    ? `The copy file needs ${absent.join(" and ")}.`
    : { lines: found.lines };
}

/** A Cloudflare Tunnel's token, alone in its file. */
export function tunnelFrom(text: string): Lines {
  const token = text.trim();
  return /^[\w+/=-]{40,}$/u.test(token)
    ? { lines: [token] }
    : "The tunnel file must hold only the tunnel's token.";
}
