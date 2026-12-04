// A made-up custom pipe for tests: a help desk's tickets over a REST API.
import type { Context } from "../command.ts";
import { jobReplies, type FakeDagster } from "../dagster/fake.ts";
import passed from "../dagster/fixtures/pipe-check-passed.json" with { type: "json" };
import listing from "../dagster/fixtures/listing-source-check.json" with { type: "json" };
import started from "../dagster/fixtures/started.json" with { type: "json" };
import type { PipeDraft } from "../pipes/draft.ts";
import { runCommand } from "../registry.ts";
import { git } from "../repo/git.ts";

export const HELPDESK: PipeDraft = {
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.helpdesk.example"],
  client: {
    base_url: "https://api.helpdesk.example/v1/",
    auth: { type: "bearer", token: { setting: "api_token" } },
    paginator: { type: "json_link", next_url_path: "next" },
  },
  resource_defaults: { primary_key: "id" },
  resources: [{ name: "tickets", endpoint: { path: "tickets", data_selector: "data" } }],
  keys: [{ name: "api_token", label: "API token", description: "Settings, then API." }],
};

/** Python for a resource the settings can't describe: a sign-in that trades a secret for a token. */
export const HELPDESK_CODE = `def tickets(http, since=None):
    secret = http.setting("client_secret")
    token = http.post("token", json={"secret": secret}).json()["token"]
    found = http.get("tickets", headers={"Authorization": "Bearer " + token}).json()
    yield found["data"]
`;

/** The help desk's pipe with its tickets from Python and its notes from settings. */
export const HELPDESK_PYTHON: PipeDraft = {
  pipe: "helpdesk",
  description: "Tickets from the help desk.",
  hosts: ["api.helpdesk.example"],
  client: { base_url: "https://api.helpdesk.example/v1/" },
  python: { settings: ["client_secret"] },
  resources: [
    { name: "tickets", python: "tickets", primary_key: "id" },
    { name: "notes", endpoint: { path: "notes" } },
  ],
  keys: [{ name: "client_secret", label: "Client secret", description: "Settings, then API." }],
  code: HELPDESK_CODE,
};

/** Starts a real Dipper check of the help desk and returns its scratch commit. */
export async function checkHelpdesk(dagster: FakeDagster, context: Context): Promise<string> {
  dagster.replies.push(...jobReplies(listing, "source_check"), { body: started });
  const input = { kind: "source.pipe", name: "helpdesk", version: 1 };
  const result = await runCommand("draft.check", input, context);
  if (!result.ok) {
    throw new Error(result.error.message);
  }
  return (await git(context.repoDir, ["rev-parse", "dipper/source-check/helpdesk"])).trim();
}

/** Dagster's passing report with the scratch commit of this test's first draft. */
export function passedPipeCheck(commit: string): { body: typeof passed } {
  const body = structuredClone(passed);
  const [run] = body.data.runsOrError.results;
  const entry = run?.eventConnection.events
    .find(({ __typename }) => __typename === "ExecutionStepOutputEvent")
    ?.metadataEntries?.find(({ label }) => label === "commit");
  if (entry === undefined) {
    throw new Error("The pipe check fixture needs a commit.");
  }
  entry.text = commit;
  return { body };
}
