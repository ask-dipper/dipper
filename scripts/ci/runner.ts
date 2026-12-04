const RUNNERS = {
  blacksmith: "blacksmith-4vcpu-ubuntu-2404-arm",
  avrea: "avrea-ubuntu-latest-4-vcpu-8gb",
  "github-hosted": "ubuntu-24.04",
};

// Blacksmith's 3,000 included minutes are in billing units, not wall-clock minutes.
// Leave room for the whole run and for usage the provider hasn't reported yet.
const BLACKSMITH_STOP_AT = 2900;
const AVREA_RESERVE_CENTS = 50;
const AVREA_API = "https://api.avrea.com";
type Request = (url: string, options: RequestInit) => Promise<Response>;

function manualRunner(choice: string): string | undefined {
  if (choice === "blacksmith" || choice === "avrea" || choice === "github-hosted") {
    return RUNNERS[choice];
  }
  return undefined;
}

export async function pickRunner(
  choice: string,
  blacksmithUsage: string,
  readAvrea: () => Promise<number | undefined>,
): Promise<{ runner: string; reason: string }> {
  const manual = manualRunner(choice);
  if (manual !== undefined) {
    return { runner: manual, reason: "chosen by hand" };
  }
  const used = Number(blacksmithUsage);
  if (blacksmithUsage.trim() !== "" && used >= 0 && used < BLACKSMITH_STOP_AT) {
    return { runner: RUNNERS.blacksmith, reason: "Blacksmith has room in its included allowance" };
  }
  const cents = await readAvrea();
  if (cents !== undefined && cents > AVREA_RESERVE_CENTS) {
    return { runner: RUNNERS.avrea, reason: "Avrea has room in its included allowance" };
  }
  return {
    runner: RUNNERS["github-hosted"],
    reason: "no third-party allowance could be confirmed",
  };
}

function field(value: unknown, key: string): unknown {
  if (value !== null && typeof value === "object" && key in value) {
    const result: unknown = Reflect.get(value, key);
    return result;
  }
  return undefined;
}

async function avreaData(path: string, token: string, request: Request): Promise<unknown> {
  const reply = await request(`${AVREA_API}${path}`, {
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
    redirect: "error",
    signal: AbortSignal.timeout(8_000),
  });
  const body: unknown = reply.ok ? await reply.json() : undefined;
  return field(body, "data");
}

async function avreaOrg(
  token: string,
  slug: string,
  request: Request,
): Promise<string | undefined> {
  const orgs = await avreaData("/users/me/organizations", token, request);
  if (!Array.isArray(orgs)) {
    return undefined;
  }
  const match: unknown = orgs.find((entry: unknown) => field(entry, "slug") === slug);
  const id = field(match, "organization_id");
  return typeof id === "string" && id !== "" ? id : undefined;
}

/** Missing, expired or under-scoped credentials count as unknown, not as free credit. */
export async function avreaCredit(
  token: string,
  orgId: string,
  githubOwner: string,
  request: Request,
): Promise<number | undefined> {
  if (token === "" || token === "UNCONFIGURED") {
    return undefined;
  }
  try {
    const id = orgId || (await avreaOrg(token, githubOwner, request));
    if (id === undefined) {
      return undefined;
    }
    const data = await avreaData(
      `/orgs/${encodeURIComponent(id)}/billing/current-usage`,
      token,
      request,
    );
    const cents = field(data, "free_tier_cents_remaining");
    return typeof cents === "number" && Number.isSafeInteger(cents) && cents >= 0
      ? cents
      : undefined;
  } catch {
    // A billing outage shouldn't block CI. Keep credentials and provider details out of logs.
    return undefined;
  }
}
