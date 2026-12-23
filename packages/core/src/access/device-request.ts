// What `dipper login` asks for (concept/hosting.md#signing-in-from-the-cli), in the OAuth scope of
// its device request, which is the only free text Better Auth keeps with one: whether the sign-in
// may make changes, and the computer it is for. The CLI writes it, the server checks it, and the
// approval page shows it.

/** The client ID the CLI names itself with. The server takes no other. */
export const DEVICE_CLIENT = "dipper-cli";

/** The longest computer name Dipper keeps. */
const MACHINE_LENGTH = 64;
const MACHINE = "machine:";

export interface DeviceRequest {
  /** "read" for `dipper login --read-only`. */
  readonly scope: "read" | "write";
  /** What the computer calls itself, such as sams-laptop. */
  readonly machine?: string | undefined;
}

/** A computer's name on one line, without control characters or marks that reorder text. */
function plainName(name: string): string | undefined {
  const plain = name.replace(/[\p{C}\p{Z}\s]+/gu, " ").trim();
  const short = Array.from(plain).slice(0, MACHINE_LENGTH).join("").trim();
  return short === "" ? undefined : short;
}

/** The scope the CLI sends to /api/auth/device/code. */
export function deviceScope({ scope, machine }: DeviceRequest): string {
  const name = machine === undefined ? undefined : plainName(machine.toWellFormed());
  return name === undefined ? scope : `${scope} ${MACHINE}${encodeURIComponent(name)}`;
}

function decoded(text: string): string | undefined {
  try {
    return decodeURIComponent(text);
  } catch (error) {
    if (error instanceof URIError) {
      return undefined;
    }
    throw error;
  }
}

/** What a device request's scope asks for, or undefined when it isn't one the CLI writes. */
export function readDeviceScope(text: string | null | undefined): DeviceRequest | undefined {
  const [scope, named, ...rest] = (text ?? "").split(" ");
  if ((scope !== "read" && scope !== "write") || rest.length > 0) {
    return undefined;
  }
  if (named === undefined) {
    return { scope };
  }
  const name = named.startsWith(MACHINE) ? decoded(named.slice(MACHINE.length)) : undefined;
  // Only the exact text deviceScope writes, so nothing else reaches the approval page.
  return name !== undefined && plainName(name) === name ? { scope, machine: name } : undefined;
}
