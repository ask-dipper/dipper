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

const PrivateRepo = Type.Object({ visibility: Type.Literal("private") });

async function requirePrivate(check: Response): Promise<void> {
  const metadata: unknown = check.ok
    ? await check.json().catch((cause: unknown) => {
        throw new CommandError("upstream", "Couldn't verify the private feedback inbox.", {
          cause,
        });
      })
    : undefined;
  if (!Value.Check(PrivateRepo, metadata)) {
    throw new CommandError(
      "upstream",
      "Feedback wasn't sent. Dipper couldn't verify a private GitHub inbox.",
    );
  }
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
  const { client, release } = settings;
  const repo = `${url}/repos/${settings.repo}`;
  const request = async (path: string, signal?: AbortSignal, body?: string): Promise<Response> =>
    fetch(repo + path, {
      method: body === undefined ? "GET" : "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${settings.token}`,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "dipper",
      },
      ...(body === undefined ? {} : { body }),
      // A redirect would resend the token, and turn the POST into a GET.
      redirect: "error",
      signal: within(TIMEOUT_MS, signal),
    }).catch((error: unknown) => {
      throw noReply(GITHUB, error, signal);
    });
  return {
    destination: settings.repo,
    details: [
      ...(client === undefined ? [] : [`Client: ${client}`]),
      ...(release === undefined ? [] : [`Release: ${release}`]),
    ],
    file: async (issue, signal): Promise<FiledIssue> => {
      const check = await request("", signal);
      await requirePrivate(check);
      const label = await request(`/labels/${LABEL}`, signal);
      if (!label.ok) {
        throw new CommandError(
          "upstream",
          "Feedback wasn't sent. Check the feedback label in the private inbox.",
        );
      }
      const response = await request(
        "/issues",
        signal,
        JSON.stringify({
          title: issue.title,
          body: issue.body,
          labels: [LABEL],
        }),
      );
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

/** Timeout for reading public GitHub Releases; short so Stack falls back to local notes quickly. */
const RELEASES_TIMEOUT_MS = 5_000;

/**
 * Fetches JSON from a public GitHub API endpoint without credentials. Returns undefined when
 * offline, rate-limited, or GitHub answers with a non-2xx status.
 */
export async function fetchPublicGithubJson(
  path: string,
  signal?: AbortSignal,
  url = GITHUB_URL,
): Promise<unknown> {
  try {
    const response = await fetch(`${url}${path}`, {
      method: "GET",
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "dipper",
      },
      signal: within(RELEASES_TIMEOUT_MS, signal),
    });
    if (!response.ok) {
      return undefined;
    }
    return await response.json();
  } catch {
    return undefined;
  }
}
