// The rules for an address people give Dipper to send a key or a sign-in to, and for the header that
// carries a key. MCP servers (mcp/file.ts) and connections (connections/rules.ts) share them.

/**
 * Who Dipper says it is on every request it sends out. Some APIs, such as Squarespace's and GitHub's,
 * refuse a request that doesn't say, with the same 403 as for a key that may not read something.
 */
export const USER_AGENT = "Dipper";

/** What is wrong with the address, if anything. A key or a sign-in only ever goes over https. */
export function addressProblem(address: string): string | undefined {
  // A parser drops line breaks, so the address people see could differ from the one called.
  if (!/^[\x21-\x7e]+$/u.test(address)) {
    return "The address can hold only plain letters, digits, and signs, with no spaces.";
  }
  const url = URL.parse(address);
  if (url?.protocol !== "https:") {
    return `${address} isn't an https address.`;
  }
  return url.username !== "" || url.password !== "" || url.hash !== ""
    ? "The address can't hold a name, a password, or a #."
    : undefined;
}

/** Headers the transport sets itself, or that would change where or how a request goes. */
const TAKEN_HEADER =
  /^(?:host|cookie|connection|content-.*|accept|origin|transfer-encoding|proxy-.*|mcp-.*)$/iu;

/** Whether a header is one that Dipper sets, so nobody can put a key or anything else in it. */
export const takenHeader = (name: string): boolean => TAKEN_HEADER.test(name);
