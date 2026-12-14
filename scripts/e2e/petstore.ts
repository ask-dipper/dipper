// The synthetic Petstore, served inside the local stack: draft a custom pipe, check and load
// it, model the result in dbt, read the expected number through Cube, then remove it all.
import { at, entryWith, listAt, numberAt, textAt } from "./read.ts";
import { cubeSteps, loadNamed, loadOnce, modelSteps } from "./shared.ts";
import { removalSteps } from "./removal.ts";
import { StepFailed, type Kit, type Step } from "./steps.ts";

const PIPE = "e2e_petstore";
const HOST = "petstore.e2e.test";
const LOAD = `pipe_${PIPE}_load`;
const STAGED = `stg_${PIPE}__pets`;
const MODEL = "fct_e2e_pets";
/** The publisher's decision on personal data: no table of the demo holds any. */
const PII = { pets: [], pets__photo_urls: [], pets__tags: [] };

/** The pipe as source.pipe.draft takes it, with the fixture's made-up access key. */
const DRAFT = {
  pipe: PIPE,
  description: "Synthetic pets from the local Petstore fixture.",
  hosts: [HOST],
  client: {
    base_url: `https://${HOST}/api/v3/`,
    auth: { type: "api_key", name: "api_key", location: "header", api_key: { setting: "api_key" } },
  },
  resources: [
    {
      name: "pets",
      endpoint: {
        path: "pet/findByStatus",
        params: { status: "available" },
        paginator: { type: "single_page" },
      },
      primary_key: "id",
      write_disposition: "replace",
    },
  ],
  keys: [
    {
      name: "api_key",
      label: "API key",
      description: "The local Petstore fixture takes the key special-key.",
    },
  ],
};

/** Publishes the checked draft as the developer, who decides which columns hold personal data. */
function publishStep(versionNow: () => number): Step {
  return {
    name: "Publish the pipe",
    run: async (kit) => {
      const input = { kind: "source.pipe", name: PIPE, version: versionNow(), pii: PII };
      const published = await kit.ok({
        as: kit.people.developer,
        command: "draft.publish",
        input,
      });
      if (textAt(published, "load", "name") !== LOAD) {
        throw new StepFailed(`Publishing returned no load named ${LOAD}.`);
      }
      const source = textAt(published, "source_file");
      if (source === undefined) {
        throw new StepFailed("Publishing wrote no dbt source for the pipe's tables.");
      }
      const schedules = listAt(await loadNamed(kit, LOAD), "schedules");
      return `${LOAD} is listed with ${String(schedules.length)} schedule, off. dbt reads its tables through ${source}.`;
    },
  };
}

/** The check of the pipe's draft once it has ended, or undefined while it waits or runs. */
async function endedCheck(kit: Kit): Promise<unknown> {
  const input = { kind: "source.pipe", name: PIPE };
  const got = await kit.ok({ as: kit.people.developer, command: "draft.check.get", input });
  const check = at(got, "check");
  const status = textAt(check, "run", "status");
  if (at(check, "current") !== true || status === "queued" || status === "running") {
    return undefined;
  }
  if (status !== "succeeded") {
    throw new StepFailed(
      `The pipe's check ${status ?? "is missing"}: ${textAt(check, "reason") ?? "no reason given"}`,
    );
  }
  return check;
}

function pipeSteps(): Step[] {
  let version = 0;
  return [
    {
      name: "Draft the Petstore pipe",
      run: async (kit) => {
        const as = kit.people.developer;
        const saved = await kit.ok({ as, command: "source.pipe.draft", input: DRAFT });
        version = numberAt(saved, "version") ?? 0;
        return `Version ${String(version)} would write ${textAt(saved, "file") ?? "?"}.`;
      },
    },
    {
      name: "Enter the pipe's key in its form",
      run: async (kit) => {
        const as = kit.people.developer;
        const form = await kit.ok({ as, command: "source.key.form", input: { source: PIPE } });
        const hosts = listAt(form, "hosts");
        if (!hosts.includes(HOST)) {
          throw new StepFailed(`The key form names ${JSON.stringify(hosts)}, not ${HOST}.`);
        }
        const input = {
          source: PIPE,
          confirmed: { file: `${PIPE}.json`, hosts: [HOST] },
          values: { api_key: "special-key" },
        };
        const set = await kit.ok({ as, command: "source.key.set", input });
        if (at(set, "key", "set") !== true) {
          throw new StepFailed("source.key.set says the key isn't set.");
        }
        return `The form is bound to ${HOST}, and the key is set.`;
      },
    },
    {
      name: "Test-load the draft into a scratch dataset",
      run: async (kit) => {
        const input = { kind: "source.pipe", name: PIPE, version };
        await kit.ok({ as: kit.people.developer, command: "draft.check", input });
        const check = await kit.until("the pipe's check to end", async () => endedCheck(kit));
        const pets = numberAt(entryWith(listAt(check, "tables"), "name", "pets"), "rows") ?? 0;
        if (pets <= 0) {
          throw new StepFailed(`The check loaded no pets: ${JSON.stringify(at(check, "tables"))}`);
        }
        return `${String(pets)} pets loaded into ${textAt(check, "dataset") ?? "the scratch dataset"}.`;
      },
    },
    publishStep(() => version),
  ];
}

async function refreshSchedule(kit: Kit): Promise<unknown> {
  const schedules = listAt(await loadNamed(kit, LOAD), "schedules");
  const found = schedules.find((schedule) => at(schedule, "cadence") !== undefined);
  if (found === undefined) {
    throw new StepFailed(`${LOAD} has no schedule whose cadence client.yaml sets.`);
  }
  return found;
}

async function applySchedule(kit: Kit, input: Record<string, unknown>): Promise<void> {
  const as = kit.people.developer;
  const plan = await kit.ok({ as, command: "load.schedule.preview", input });
  const version = textAt(plan, "version");
  if (version === undefined || !listAt(listAt(plan, "changes")[0], "next").length) {
    throw new StepFailed("No version or upcoming starts in the schedule preview.");
  }
  await kit.ok({ as, command: "load.schedule.apply", input: { ...input, version } });
}

const scheduleSteps: Step[] = [
  {
    name: "Switch the pipe schedule on and see its next run",
    run: async (kit) => {
      const schedule = textAt(await refreshSchedule(kit), "name") ?? "";
      const input = { load: LOAD, schedule, on: true };
      await kit.ok({ as: kit.people.developer, command: "load.schedule", input });
      const now = await refreshSchedule(kit);
      if (at(now, "on") !== true || textAt(now, "nextRunAt") === undefined) {
        throw new StepFailed(`${schedule} isn't on with a next run.`);
      }
      return `${schedule} is on: ${textAt(now, "when") ?? "?"}.`;
    },
  },
  {
    name: "Verify a weekday calendar in Dagster and undo it",
    run: async (kit) => {
      const before = await refreshSchedule(kit);
      const schedule = textAt(before, "name");
      const rules = [{ start: "00:17", everyMinutes: 240, weekdays: [1, 2, 3, 4, 5] }];
      await applySchedule(kit, {
        changes: [{ load: LOAD, schedule, calendar: { rules, zone: "America/New_York" } }],
      });
      const active = await refreshSchedule(kit);
      if (
        at(active, "on") !== true ||
        textAt(active, "cron") !== "17 0,4,8,12,16,20 * * 1,2,3,4,5" ||
        textAt(active, "nextRunAt") === undefined
      ) {
        throw new StepFailed(
          "Dagster did not switch the running pipe to four-hourly weekday starts at :17.",
        );
      }
      await applySchedule(kit, { undo: "latest" });
      const restored = await refreshSchedule(kit);
      if (at(restored, "on") !== true || textAt(restored, "cron") !== textAt(before, "cron")) {
        throw new StepFailed("Undo did not restore the original schedule.");
      }
      return "A running pipe switched to :17 every four hours on weekdays and back to its original timing.";
    },
  },
  {
    name: "Change the pipe cadence and switch the schedule off",
    run: async (kit) => {
      const as = kit.people.developer;
      const schedule = textAt(await refreshSchedule(kit), "name") ?? "";
      const input = { load: LOAD, schedule, cadence: "hourly" };
      await kit.ok({ as, command: "load.cadence.preview", input });
      await kit.ok({ as, command: "load.cadence.set", input });
      const now = await refreshSchedule(kit);
      if (textAt(now, "cadence", "current") !== "hourly" || at(now, "on") !== true) {
        throw new StepFailed(`After the change the schedule is ${JSON.stringify(now)}.`);
      }
      await kit.ok({ as, command: "load.schedule", input: { load: LOAD, schedule, on: false } });
      return "Hourly now, then switched off.";
    },
  },
];

/** The pet's columns, the same in the staging model and the mart on it. */
const PET_COLUMNS = [
  {
    name: "pet_id",
    description: "The pet's id.",
    type: "bigint",
    pii: false,
    unique: true,
    notNull: true,
    identity: { kind: "analytical", meaning: "The pet, as the Petstore numbers it." },
  },
  { name: "pet_name", description: "The pet's name.", type: "varchar", pii: false },
  { name: "status", description: "Whether the pet is for sale.", type: "varchar", pii: false },
];

/** Every step of the Petstore path, in order. */
export function petstorePath(): Step[] {
  return [
    ...pipeSteps(),
    loadOnce(LOAD),
    ...scheduleSteps,
    ...modelSteps({
      model: STAGED,
      folder: `staging/${PIPE}`,
      description: "One row is one pet, as the Petstore sent it.",
      sql: `select id as pet_id, name as pet_name, status from {{ source('${PIPE}', 'pets') }}`,
      key: ["pet_id"],
      columns: PET_COLUMNS,
    }),
    ...modelSteps({
      model: MODEL,
      description: "One row is one pet for sale in the Petstore.",
      sql: `select pet_id, pet_name, status from {{ ref('${STAGED}') }}`,
      key: ["pet_id"],
      columns: PET_COLUMNS,
    }),
    ...cubeSteps({
      metric: "e2e_pets.count",
      expected: 2,
      draft: {
        mart: MODEL,
        name: "e2e_pets",
        title: "Pets",
        description: "One row is one pet for sale in the Petstore.",
        primary_key: "pet_id",
        dimensions: [{ column: "status", title: "Status", type: "string" }],
        metrics: [
          {
            name: "count",
            title: "Pets",
            description: "How many pets the Petstore lists.",
            type: "count",
            format: "number",
            better: "higher",
          },
        ],
        groups: ["everyone"],
      },
    }),
    ...removalSteps({ pipe: PIPE, load: LOAD, cube: "e2e_pets", models: [MODEL, STAGED] }),
  ];
}
