// A made-up pipe's draft for the Data health page's stories and tests: Maya's Klaviyo pipe, whose
// check loaded profiles and campaigns on the morning of November 18, 2026.
import type { KeptPipeDraft, ListedDraft, PipeCheckNow } from "@dipper/core/browser";

export const KLAVIYO_DRAFT: ListedDraft = {
  kind: "source.pipe",
  name: "klaviyo",
  title: "Profiles and campaigns from Klaviyo.",
  by: "maya@acme.com",
  at: "2026-11-18T14:05:00.000Z",
  version: 3,
};

export const KLAVIYO_KEPT: KeptPipeDraft = {
  name: KLAVIYO_DRAFT.name,
  by: KLAVIYO_DRAFT.by,
  at: KLAVIYO_DRAFT.at,
  definition: {
    pipe: "klaviyo",
    description: "Profiles and campaigns from Klaviyo.",
    hosts: ["a.klaviyo.com"],
    client: { base_url: "https://a.klaviyo.com" },
    resources: [{ name: "profiles" }, { name: "campaigns" }],
    keys: [],
  },
  version: 3,
};

/** A check of version 3 that loaded two tables. */
export const KLAVIYO_LOADED: NonNullable<PipeCheckNow["check"]> = {
  version: 3,
  current: true,
  hosts: ["a.klaviyo.com"],
  run: {
    id: "check-7",
    status: "succeeded",
    startedAt: "2026-11-18T14:08:00.000Z",
    endedAt: "2026-11-18T14:11:00.000Z",
  },
  tables: [
    {
      name: "profiles",
      rows: 1204,
      columns: { id: "text", email: "text", phone_number: "text", created: "timestamp" },
      sample: [],
    },
    {
      name: "campaigns",
      rows: 96,
      columns: { id: "text", name: "text", send_time: "timestamp" },
      sample: [],
    },
  ],
};

/** The draft at version 3, whose latest check loaded it. */
export const KLAVIYO_CHECK: PipeCheckNow = { version: 3, check: KLAVIYO_LOADED };
