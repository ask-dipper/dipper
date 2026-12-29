// Cached reader for Dipper and Dipper Connectors releases from GitHub Releases. Falls back to
// undefined when offline or rate-limited so stack.get can use local CHANGELOG.md files instead.
import Type, { type Static } from "typebox";
import { Value } from "typebox/value";
import { buildRelease, byVersion, type Releases } from "../toolkit/releases.ts";
import { fetchPublicGithubJson } from "./issues.ts";

const RELEASES_PATH = "/repos/ask-dipper/dipper/releases?per_page=100";
/** Keep fetched releases for 15 minutes so opening Settings doesn't burn GitHub's rate limit. */
const CACHE_TTL_MS = 15 * 60 * 1000;

const GithubReleaseItem = Type.Object({
  tag_name: Type.String(),
  body: Type.Optional(Type.Union([Type.String(), Type.Null()])),
  draft: Type.Optional(Type.Boolean()),
});
const GithubReleaseList = Type.Array(GithubReleaseItem);
type GithubRelease = Static<typeof GithubReleaseItem>;

export interface FetchedReleases {
  readonly dipper: Releases;
  readonly connectors: Releases;
  readonly checkedAt: string;
}

const DIPPER_TAG = /^v(\d+\.\d+\.\d+)$/u;
const CONNECTORS_TAG = /^connectors-v(\d+\.\d+\.\d+)$/u;
const CHANGES_HEADING = /^## Changes[ \t]*$/mu;

/** Extracts the changelog bullets from a GitHub Release body (after `## Changes` when present). */
export function extractReleaseNotes(body: string | null | undefined): string {
  const text = (body ?? "").replace(/\r\n/gu, "\n").trim();
  if (text === "") {
    return "";
  }
  const heading = CHANGES_HEADING.exec(text);
  const section = heading === null ? text : text.slice(heading.index + heading[0].length).trim();
  return section === "No unreleased entries." ? "" : section;
}

/** Parses a list of GitHub releases into Dipper and Dipper Connectors release sets. */
export function parseGithubReleases(
  items: readonly GithubRelease[],
  checkedAt: string,
): FetchedReleases {
  const dipperReleases = [];
  const connectorsReleases = [];
  let dipperUnreleased = "";
  let connectorsUnreleased = "";

  for (const item of items) {
    if (item.draft === true) {
      continue;
    }
    const notes = extractReleaseNotes(item.body);
    const dipperMatch = DIPPER_TAG.exec(item.tag_name);
    if (dipperMatch?.[1] !== undefined) {
      dipperReleases.push(buildRelease(dipperMatch[1], notes));
      continue;
    }
    const connectorsMatch = CONNECTORS_TAG.exec(item.tag_name);
    if (connectorsMatch?.[1] !== undefined) {
      connectorsReleases.push(buildRelease(connectorsMatch[1], notes));
      continue;
    }
    if (item.tag_name === "nightly") {
      dipperUnreleased = notes;
    } else if (item.tag_name === "connectors-nightly") {
      connectorsUnreleased = notes;
    }
  }

  dipperReleases.sort((a, b) => byVersion(a.version, b.version));
  connectorsReleases.sort((a, b) => byVersion(a.version, b.version));
  return {
    dipper: { releases: dipperReleases, unreleased: dipperUnreleased },
    connectors: { releases: connectorsReleases, unreleased: connectorsUnreleased },
    checkedAt,
  };
}

let cached: { readonly data: FetchedReleases; readonly expiresAt: number } | undefined;

/**
 * Fetches Dipper and Dipper Connectors releases from GitHub, caching the result for 15 minutes.
 * Returns undefined when offline, rate-limited, or the response doesn't match the expected shape.
 */
export async function fetchGithubReleases(
  refresh = false,
  signal?: AbortSignal,
  now: () => number = Date.now,
): Promise<FetchedReleases | undefined> {
  if (!refresh && cached !== undefined && now() < cached.expiresAt) {
    return cached.data;
  }
  const raw = await fetchPublicGithubJson(RELEASES_PATH, signal);
  if (!Value.Check(GithubReleaseList, raw)) {
    return undefined;
  }
  const data = parseGithubReleases(raw, new Date(now()).toISOString());
  cached = { data, expiresAt: now() + CACHE_TTL_MS };
  return data;
}
