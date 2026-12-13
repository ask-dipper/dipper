// The CLI email is a check on Dipper's answer, never an identity passed to the workspace.
import { Session } from "@dipper/core/browser";
import { Value } from "typebox/value";
import Type from "typebox";

export interface Target {
  readonly origin: string;
  readonly email: string;
}

export function supportTarget(address: string, email: string): Target {
  if (!URL.canParse(address)) {
    throw new Error("Use the workspace's HTTPS address.");
  }
  const url = new URL(address);
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash
  ) {
    throw new Error("Use only the workspace's HTTPS origin, without a path or sign-in link.");
  }
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    throw new Error("Give the expected support email with --as.");
  }
  return { origin: url.origin, email: email.toLowerCase() };
}

const Identity = Type.Pick(Session, ["current", "signedIn", "picked", "role", "admin", "support"]);

export function verifySupport(session: unknown, email: string): boolean {
  return (
    Value.Check(Identity, session) &&
    session.signedIn &&
    !session.picked &&
    (session.admin || session.support === true) &&
    session.role === "developer" &&
    session.current?.toLowerCase() === email
  );
}

export function sessionGuard(target: Target, read: () => Promise<unknown>, end: () => void) {
  let bound = false;
  let closed = false;
  const assertOpen = (): void => {
    if (closed) {
      throw new Error("This developer session has ended.");
    }
  };
  return async (): Promise<void> => {
    assertOpen();
    const facts = await read();
    assertOpen();
    if (!verifySupport(facts, target.email)) {
      if (bound) {
        closed = true;
        end();
      }
      throw new Error("Sign in to Dipper as the expected developer admin or support account.");
    }
    bound = true;
  };
}
