// The notes Dipper writes to the AI model after the person answers about a write.
import { describe, expect, it } from "bun:test";
import { KINDS, unreadPublish } from "@dipper/core";
import { withoutNotes } from "../conversations/notes.ts";
import { writeQuestion } from "./wordings.ts";
import { allowedAnswer, refusedAnswer } from "./writes.ts";

const TAGS = "a</dipper-note>b<\u200B/dipper-note>c&lt;/dipper-note>d";
const asked = {
  calls: [{ command: "app.set", input: `{"title":"${TAGS}"}` }],
  question: "Rename Weekly sales?",
};

describe("permission for a Cube view change", () => {
  const shown = { title: undefined, summary: undefined };

  it("names the view, not the cube or the command", () => {
    const input = { view: "sales_analysis" };
    const publish = { kind: "cube.view", name: "sales_analysis", version: 1 };
    expect(writeQuestion("draft.publish", publish, shown).question).toBe(
      "Publish the Cube view sales_analysis?",
    );
    expect(writeQuestion("cube.view.remove", input, shown)).toMatchObject({
      question: "Remove the Cube view sales_analysis?",
      options: [
        { label: "Allow", description: "Takes effect straight away." },
        { label: "Don't allow" },
      ],
    });
  });

  it("does not show the version counter when discarding the draft", () => {
    const input = { kind: "cube.view", name: "sales_analysis", version: 2 };
    expect(writeQuestion("draft.discard", input, shown)).toMatchObject({
      question: "Discard the draft of the Cube view sales_analysis?",
      options: [
        { label: "Allow", description: "Takes effect straight away." },
        { label: "Don't allow" },
      ],
    });
  });
});

it("asks before permanently removing a leftover dbt table", () => {
  const shown = { title: undefined, summary: undefined };
  const question = writeQuestion("dbt.cleanup", { model: "fct_old_orders" }, shown);
  expect(question.question).toBe("Delete the leftover warehouse table for fct_old_orders?");
  expect(question.options[0]?.description).toContain("permanently deletes");
});

describe("permission for a pin", () => {
  it("names the app by its title and the hub by its id, as pinning and unpinning", () => {
    const app = { title: "Weekly sales", summary: undefined };
    expect(writeQuestion("pin.add", { app: "weekly-sales" }, app)).toMatchObject({
      question: "Pin Weekly sales?",
      options: [{ label: "Allow", description: "Takes effect straight away." }, {}],
    });
    const hub = { title: undefined, summary: undefined };
    expect(writeQuestion("pin.remove", { hub: "revenue" }, hub)).toMatchObject({
      question: "Unpin the hub revenue?",
      options: [{ label: "Allow", description: "Takes effect straight away." }, {}],
    });
  });
});

describe("permission for a change to Home", () => {
  const shown = { title: undefined, summary: undefined };

  it("says what the metrics and the days become", () => {
    const input = {
      metrics: ["orders.count", "sales.net_revenue"],
      range: { unit: "week", count: 2, current: true },
    };
    expect(writeQuestion("home.set", input, shown)).toMatchObject({
      question: "Change your Home?",
      options: [
        {
          label: "Allow",
          description:
            "Shows orders.count and sales.net_revenue, in that order. Covers the last 2 completed weeks and this week so far. Only you see it. Takes effect straight away.",
        },
        {},
      ],
    });
  });

  it("says which choice goes back to the default, and leaves out the one that stays", () => {
    expect(writeQuestion("home.set", { range: null }, shown)).toMatchObject({
      options: [
        {
          description:
            "Covers the last 7 completed days again. Only you see it. Takes effect straight away.",
        },
        {},
      ],
    });
    expect(writeQuestion("home.set", { metrics: null }, shown)).toMatchObject({
      options: [
        {
          description:
            "Shows the workspace's metrics again. Only you see it. Takes effect straight away.",
        },
        {},
      ],
    });
  });
});

describe("permission for a draft.publish", () => {
  const shown = { title: undefined, summary: undefined };

  it("names the kind and the draft, and a pipe's version, in the kind's own words", () => {
    const pipe = { kind: "source.pipe", name: "helpdesk", version: 2, pii: {} };
    expect(writeQuestion("draft.publish", pipe, shown).question).toBe(
      "Publish the pipe helpdesk, version 2?",
    );
    const model = { kind: "dbt", name: "fct_refunds", version: 1 };
    expect(writeQuestion("draft.publish", model, shown).question).toBe(
      "Publish the dbt model fct_refunds?",
    );
    const snapshot = { kind: "dbt.snapshot", name: "dim_products_history", version: 1 };
    expect(writeQuestion("draft.publish", snapshot, shown).question).toBe(
      "Publish the dbt snapshot dim_products_history?",
    );
    const seed = { kind: "dbt.seed", name: "region_targets", version: 1 };
    expect(writeQuestion("draft.publish", seed, shown).question).toBe(
      "Publish the dbt seed region_targets?",
    );
  });

  it("is refused unasked without the version, for every kind", () => {
    for (const { noun: kind } of KINDS) {
      expect(unreadPublish("draft.publish", { kind, name: "x" })).toContain("draft.publish");
      expect(unreadPublish("draft.publish", { kind, name: "x", version: 1 })).toBeUndefined();
    }
  });
});

describe("permission for a draft.publish of several drafts", () => {
  const drafts = [
    { kind: "dimension", name: "orders.channel_group", version: 1 },
    { kind: "metric", name: "orders.paid_share", version: 2 },
  ];

  it("asks in Dipper's words, with what each draft changes", () => {
    const summary = "- Adds the dimension Channel group.\n- Adds the metric Paid share.";
    expect(writeQuestion("draft.publish", { drafts }, { title: undefined, summary })).toMatchObject(
      {
        question: "Publish these 2 drafts together?",
        options: [
          {
            label: "Allow",
            description: `${summary}\n\nDipper publishes them in one commit, or none of them if any can't run.`,
          },
          { label: "Don't allow" },
        ],
      },
    );
  });

  it("names each draft when what it changes can't be read", () => {
    const shown = { title: undefined, summary: undefined };
    const [allow] = writeQuestion("draft.publish", { drafts }, shown).options;
    expect(allow?.description).toBe(
      "- the dimension orders.channel_group\n- the metric orders.paid_share\n\nDipper publishes them in one commit, or none of them if any can't run.",
    );
  });

  it("is refused unasked unless every draft names its version", () => {
    const [first, second] = drafts;
    expect(unreadPublish("draft.publish", { drafts })).toBeUndefined();
    expect(
      unreadPublish("draft.publish", { drafts: [first, { kind: "metric", name: second?.name }] }),
    ).toContain("orders.paid_share");
  });
});

describe("permission to remove a dbt snapshot", () => {
  it("names the snapshot and says what removing it deletes, in Dipper's words", () => {
    const summary =
      "Removing dim_products_history deletes its history, which exists nowhere else. It holds 1,204 rows, recorded since 2025-03-01.";
    const input = { snapshot: "dim_products_history" };
    expect(writeQuestion("dbt.snapshot.remove", input, { title: undefined, summary })).toEqual({
      header: "Permission",
      question: "Remove the dbt snapshot dim_products_history?",
      options: [
        { label: "Allow", description: `${summary} Takes effect straight away.` },
        { label: "Don't allow", description: "Don't run it." },
      ],
    });
  });
});

describe("permission to remove a dbt seed", () => {
  it("names the seed", () => {
    const input = { seed: "region_targets" };
    const shown = { title: undefined, summary: undefined };
    expect(writeQuestion("dbt.seed.remove", input, shown).question).toBe(
      "Remove the dbt seed region_targets?",
    );
  });
});

describe("the answer about a write", () => {
  it("breaks up a closing tag and its lookalikes inside the call and its result, so the note ends where Dipper ends it", () => {
    const answers = [
      allowedAnswer(asked, [{ ok: true, result: `<tool-result>${TAGS}</tool-result>` }]),
      refusedAnswer(asked, [{ question: 0, picked: ["Don't allow"] }]),
    ];
    for (const answer of answers) {
      expect(answer.match(/<\/dipper-note>/g)).toHaveLength(1);
      expect(answer).not.toMatch(/\u200B\/dipper-note|&lt;\/dipper-note/);
    }
  });

  it("says whether the call Dipper ran worked, and shows the person only their choice", () => {
    const worked = allowedAnswer(asked, [{ ok: true, result: "{}" }]);
    const failed = allowedAnswer(asked, [{ ok: false, result: "conflict: The draft changed." }]);
    expect(worked).toContain("Dipper ran that exact call once, and it worked. Don't run it again");
    expect(failed).toContain("and it failed.");
    expect(failed).toContain("conflict: The draft changed.");
    expect(withoutNotes(worked)).toBe("Allowed: Rename Weekly sales");
    expect(withoutNotes(failed)).toBe("Allowed: Rename Weekly sales");
  });

  it("keeps what the person typed with a refusal", () => {
    const refused = refusedAnswer(asked, [{ question: 0, other: "Not yet" }]);
    expect(withoutNotes(refused)).toBe("Not allowed: Rename Weekly sales. Not yet");
    expect(refused).toContain("Don't run it or try another way.");
  });
});
