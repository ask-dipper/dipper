import { Problem } from "./problem.tsx";
import { useState, type ReactNode, type SyntheticEvent } from "react";
import { Button } from "../../vendor/shadcn/button.tsx";
import { Input } from "../../vendor/shadcn/input.tsx";
import type { Api, Session } from "../api.ts";
import { useAction } from "../data/action.ts";
import { returnPath } from "./return-path.ts";

export interface SignInProps {
  readonly api: Pick<Api, "emailLink" | "googleUrl">;
  readonly methods: Session["methods"];
  /** The reason a sign-in failed, from ?error= when it comes back here. */
  readonly error: string | null;
}

/** The ways to sign in. Each returns the person to the page they are on, with its inputs. */
export function SignInWays({ api, methods, error }: SignInProps): ReactNode {
  // An invite's link carries the address it was sent to.
  const [email, setEmail] = useState(
    () => new URLSearchParams(window.location.search).get("email") ?? "",
  );
  const [sentTo, setSentTo] = useState<string>();
  const { busy, problem, run } = useAction({ again: true });
  const shown = problem ?? (error === null ? undefined : reason(error));
  const sendLink = (event: SyntheticEvent) => {
    event.preventDefault();
    run(async () => {
      await api.emailLink(email, returnPath());
      setSentTo(email);
    });
  };
  const google = () => {
    run(async () => {
      window.location.assign(await api.googleUrl(returnPath()));
    });
  };
  return (
    <>
      <Problem text={shown} className="text-body text-destructive" />
      {methods.includes("google") ? (
        <Button variant="outline" onClick={google} disabled={busy}>
          Continue with Google
        </Button>
      ) : null}
      {methods.includes("email") && sentTo !== undefined ? (
        <p role="status" className="text-body">
          Check {sentTo} for a link to sign in. It works once, for 5 minutes.
        </p>
      ) : null}
      {methods.includes("email") && sentTo === undefined ? (
        <form className="flex flex-col gap-3" onSubmit={sendLink}>
          <label className="flex flex-col gap-1.5 text-body font-medium">
            Email
            <Input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(event) => {
                setEmail(event.target.value);
              }}
            />
          </label>
          <Button type="submit" disabled={busy}>
            Email me a link
          </Button>
        </form>
      ) : null}
    </>
  );
}

function reason(error: string): string {
  if (error === "address_changed") {
    return "Your Google address has changed. Choose Continue with Google again to sign in with the new one.";
  }
  return error === "not_listed"
    ? "That email can't sign in to this Dipper. Ask an admin to add you."
    : "That sign-in didn't work. Links work once, for 5 minutes. Try again.";
}
