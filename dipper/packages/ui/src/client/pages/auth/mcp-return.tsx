// Where a provider sends someone back after they sign in to an outside MCP server
// (concept/mcp-servers.md#signing-in). It takes the one-use answer out of the address, hands it to
// Dipper once, and goes back to the settings page the sign-in started from.
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { McpCommands, McpSignInAnswer } from "../../stack-api.ts";
import { errorMessage } from "../../data/load.ts";
import { Link, navigate } from "../../navigation/router.tsx";
import { Dipping } from "../../states/dipping.tsx";
import { Problem } from "../../states/problem.tsx";
import { usePageTitle } from "../../states/title.ts";
import { Card } from "./connect-card.tsx";

/** What the provider put in the address, or undefined when this isn't the way back from one. */
function answerIn(search: string): McpSignInAnswer | undefined {
  const params = new URLSearchParams(search);
  const state = params.get("state");
  if (state === null || state === "") {
    return undefined;
  }
  const [code, iss, error] = [params.get("code"), params.get("iss"), params.get("error")];
  return {
    state,
    ...(code === null ? {} : { code }),
    ...(iss === null ? {} : { iss }),
    ...(error === null ? {} : { error }),
  };
}

export function McpReturnPage({
  api,
}: {
  readonly api: Pick<McpCommands, "finishMcpSignIn">;
}): ReactNode {
  usePageTitle("MCP sign-in");
  const [answer] = useState(() => answerIn(window.location.search));
  const [problem, setProblem] = useState<string>();
  const finishing = useRef<ReturnType<typeof api.finishMcpSignIn>>(undefined);
  useEffect(() => {
    // The code works once, so it leaves the address, and the history, before anything else.
    window.history.replaceState(null, "", window.location.pathname);
    if (answer === undefined) {
      return undefined;
    }
    // Strict Mode repeats the effect, so subscribe again without sending the answer twice.
    finishing.current ??= api.finishMcpSignIn(answer);
    let live = true;
    void finishing.current.then(
      ({ page }) => {
        if (live) {
          navigate(`/settings/${page}`, { replace: true });
        }
      },
      (error: unknown) => {
        if (live) {
          setProblem(errorMessage(error));
        }
      },
    );
    return () => {
      live = false;
    };
  }, [api, answer]);
  const shown = answer === undefined ? "There is no sign-in to finish here." : problem;
  if (shown === undefined) {
    return <Dipping standalone label="Signing you in…" />;
  }
  return (
    <Card>
      <h1 className="text-headline font-semibold">You aren’t signed in</h1>
      <Problem text={shown} className="text-body" />
      <Link
        href="/settings/mcp"
        className="self-start text-body font-medium text-brand-strong hover:underline"
      >
        Go to MCP sign-ins
      </Link>
    </Card>
  );
}
