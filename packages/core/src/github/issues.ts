// Files feedback.file's issues through GitHub's API. The only module that calls GitHub;
// oxlint.config.ts allows fetch here.
import Type from "typebox";
import { Value } from "typebox/value";
import { CommandError } from "../errors.ts";
import type { FiledIssue, IssueFiler } from "../feedback/issue-filer.ts";
import { isTimeout, noReply, within, type Upstream } from "../upstream.ts";

const GITHUB_URL = "https://api.github.com";

/** GitHub answers within seconds. Past this the issue may still have been filed, so the error says to look first. */
const TIMEOUT_MS = 15_000;

/** The label every issue gets, so the Dipper team can list what came from feedback.file. */
const LABEL = "feedback";

export interface GithubSettings {
  /** A token that may write issues in the repo. It goes in a header and nowhere else. */
  readonly token: string;
  /** The repo as owner/name. */
  readonly repo: string;
  /** The client this stack serves, such as acme, when it is known. */
  readonly client?: string | undefined;
  /** The deployed version, such as a git commit, when it is known. */
  readonly release?: string | undefined;
}

// What Dipper reads from GitHub's reply to a new issue. Other fields are ignored.
const Created = Type.Object({ html_url: Type.String(), number: Type.Number() });

/** The body with a line each for the client and the release, when they are known. */
function bodyOf(body: string, { client, release }: GithubSettings): string {
  return [
    body,
    ...(client === undefined ? [] : [`Client: ${client}`]),
    ...(release === undefined ? [] : [`Release: ${release}`]),
  ].join("\n");
}

const GITHUB: Upstream = {
  name: "GitHub",
  timedOut:
    "GitHub didn't answer within 15 seconds. The issue may have been filed: check the repo before filing it again.",
  unreachable: "Can't reach GitHub.",
};

/** GitHub accepted the issue, and its reply didn't arrive whole or isn't JSON. */
function unread(error: unknown): CommandError {
  const message = isTimeout(error)
    ? "GitHub filed the issue, and its reply didn't arrive within 15 seconds. Find it in the repo."
    : "GitHub sent a reply that isn't JSON.";
  return new CommandError("upstream", message, { cause: error });
}

/**
 * A filer of issues in the repo, each labeled feedback. Failures name GitHub's status and never
 * the token. Tests pass a local `url` in place of GitHub's.
 */
export function githubIssues(settings: GithubSettings, url = GITHUB_URL): IssueFiler {
  const send = async (
    issue: { readonly title: string; readonly body: string },
    signal: AbortSignal | undefined,
  ): Promise<Response> =>
    fetch(`${url}/repos/${settings.repo}/issues`, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${settings.token}`,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "dipper",
      },
      body: JSON.stringify({
        title: issue.title,
        body: bodyOf(issue.body, settings),
        labels: [LABEL],
      }),
      // A redirect would resend the token, and turn the POST into a GET.
      redirect: "error",
      signal: within(TIMEOUT_MS, signal),
    });
  return {
    file: async (issue, signal): Promise<FiledIssue> => {
      const response = await send(issue, signal).catch((error: unknown) => {
        throw noReply(GITHUB, error, signal);
      });
      if (!response.ok) {
        throw new CommandError(
          "upstream",
          `GitHub didn't file the issue (${String(response.status)}).`,
        );
      }
      const created: unknown = await response.json().catch((error: unknown) => {
        throw unread(error);
      });
      if (!Value.Check(Created, created)) {
        throw new CommandError("upstream", "GitHub sent a reply Dipper can't read.");
      }
      return { url: created.html_url, number: created.number };
    },
  };
}
