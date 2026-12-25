// Sends groups to Klaviyo as segments, through whatever takes the requests. Here that is mock.ts.
//
// A Klaviyo segment is a rule, not a list people are added to. So this sets a property on each
// profile, then makes one segment per group that looks for it. It never subscribes anyone.
import Type, { type Static } from "typebox";
import type { Task } from "../../kernel/types.ts";

/** Sends one request. The same key twice is one request. The Klaviyo key would live behind this. */
export type Klaviyo = (key: string, path: string, data: unknown) => Promise<void>;

const PROPERTY = "dipper_first_purchase_group";
const MOST_PROFILES = 1000;
/** How long the pretend import takes, so the run really has to wait for something outside. */
const IMPORT_MS = 2000;

const Input = Type.Object({
  week: Type.String(),
  labels: Type.Array(Type.Object({ cluster: Type.String(), label: Type.String() })),
  customers: Type.Array(Type.Object({ email: Type.Union([Type.String(), Type.Null()]), label: Type.Optional(Type.String()) })),
});
type Input = Static<typeof Input>;

const reachable = ({ customers }: Input): Input["customers"] =>
  customers.filter(({ email, label }) => email !== null && label !== undefined);
const valueOf = (week: string, label: string): string => `${week.slice(0, 10)} ${label}`;

export const segments = (send: Klaviyo): Task => ({
  name: "klaviyo.segments",
  about: "Sends groups of customers to Klaviyo as segments",
  input: Input,
  output: Type.Object({ segments: Type.Array(Type.Object({ name: Type.String(), profiles: Type.Number() })), no_email: Type.Number(), mock: Type.Boolean() }),
  changes: true,
  safeAgain: true, // Kept by the run's id. The real one would set the same property to the same value.
  needs: "klaviyo.write",
  ask: (input: Input) => {
    const people = reachable(input);
    const lines = input.labels.map(({ label }) => `- ${label}: ${String(people.filter((each) => each.label === label).length)}`);
    const none = input.customers.length - people.length;
    return [
      `Send ${String(people.length)} customers to Klaviyo as ${String(lines.length)} segments (mock, nothing is sent):`,
      ...lines,
      ...(none > 0 ? [`${String(none)} without an email are left out.`] : []),
      "Nobody is subscribed to anything.",
    ].join("\n");
  },
  async run(input: Input, call) {
    const people = reachable(input);
    const post: Klaviyo = async (key, path, data) => send(`${call.id} ${key}`, path, data);
    // Klaviyo takes the profiles as a job of its own. The run sleeps until it should be done.
    if (call.memo === null) {
      for (let from = 0; from < people.length; from += MOST_PROFILES) {
        const profiles = people.slice(from, from + MOST_PROFILES).map(({ email, label = "" }) => ({
          type: "profile", attributes: { email, properties: { [PROPERTY]: valueOf(input.week, label) } },
        }));
        await post(`profiles ${String(from)}`, "/api/profile-bulk-import-jobs", {
          type: "profile-bulk-import-job", attributes: { profiles: { data: profiles } },
        });
      }
      return { wait: { until: new Date(call.now.getTime() + IMPORT_MS) }, memo: { imported: true } };
    }
    const made = [];
    for (const { label } of input.labels) {
      const name = `First purchase ${valueOf(input.week, label)}`;
      const condition = {
        type: "profile-property", property: `properties['${PROPERTY}']`,
        filter: { type: "string", operator: "equals", value: valueOf(input.week, label) },
      };
      await post(`segment ${label}`, "/api/segments", {
        type: "segment", attributes: { name, definition: { condition_groups: [{ conditions: [condition] }] } },
      });
      made.push({ name, profiles: people.filter((each) => each.label === label).length });
    }
    return { result: { segments: made, no_email: input.customers.length - people.length, mock: true } };
  },
});
