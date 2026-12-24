// The inbox prototype's made-up Acme data: Monday, December 7, 2026, with the same conversations
// seen by whoever is in them.
import type { ShownAnswer } from "@dipper/agent/browser";
import type { Conversation, Person, PersonId } from "./model.ts";

export const PEOPLE: Readonly<Record<PersonId, Person>> = {
  maya: { id: "maya", name: "Maya Chen", first: "Maya", email: "maya@acme.com" },
  priya: { id: "priya", name: "Priya Shah", first: "Priya", email: "priya@acme.com" },
  dev: { id: "dev", name: "Dev Okafor", first: "Dev", email: "dev@acme.com" },
  sam: { id: "sam", name: "Sam Lee", first: "Sam", email: "sam@acme.com" },
};

export const PERSON_IDS: readonly PersonId[] = ["maya", "priya", "dev", "sam"];

interface Series {
  readonly line: string;
  readonly field: string;
  readonly title: string;
  readonly unit: "day" | "week";
  readonly points: readonly (readonly [day: string, value: number])[];
  readonly percent?: true;
  readonly asOf: string;
}

/** A line chart, as the chat shows one. */
function chart({ line, field, title, unit, points, percent, asOf }: Series): ShownAnswer {
  const time = `sales.happened_at.${unit}`;
  return {
    line,
    app: {
      id: "answer",
      title: line,
      inputs: {
        period: {
          type: "date_range",
          default: { operator: "in_last", count: points.length, unit, completed: true },
        },
      },
      datasets: {
        answer: {
          limit: 500,
          measures: [field],
          timeDimension: {
            dimension: "sales.happened_at",
            granularity: unit,
            dateRange: "$period",
          },
        },
      },
      layout: { fill: { type: "line", id: "answer", dataset: "answer", x: time, y: [field] } },
    },
    result: {
      columns: [
        { name: time, title: unit === "day" ? "Day" : "Week", type: "time" },
        {
          name: field,
          title,
          type: "number",
          aggType: "sum",
          ...(percent === undefined ? {} : { format: "percent" }),
        },
      ],
      current: {
        dates: null,
        rows: points.map(([day, value]) => ({ [time]: day, [field]: value })),
        truncated: false,
      },
      comparison: null,
      note: null,
    },
    asOf,
  };
}

export const RETURN_RATE = chart({
  line: "Return rate by week, last 6 weeks.",
  field: "sales.return_rate",
  title: "Return rate",
  unit: "week",
  percent: true,
  points: [
    ["2026-10-26", 0.058],
    ["2026-11-02", 0.06],
    ["2026-11-09", 0.057],
    ["2026-11-16", 0.062],
    ["2026-11-23", 0.061],
    ["2026-11-30", 0.098],
  ],
  asOf: "2026-12-07T11:00:00.000Z",
});

const SHOPIFY_ORDERS = chart({
  line: "Shopify orders by day, Dec 1 to 6.",
  field: "sales.orders",
  title: "Orders",
  unit: "day",
  points: [
    ["2026-12-01", 702],
    ["2026-12-02", 688],
    ["2026-12-03", 671],
    ["2026-12-04", 734],
    ["2026-12-05", 391],
    ["2026-12-06", 0],
  ],
  asOf: "2026-12-05T19:10:00.000Z",
});

const DAILY_REVENUE = chart({
  line: "Net revenue by day, last 7 days.",
  field: "sales.net_revenue",
  title: "Net revenue",
  unit: "day",
  points: [
    ["2026-11-27", 62_300],
    ["2026-11-28", 41_800],
    ["2026-11-29", 36_100],
    ["2026-11-30", 48_700],
    ["2026-12-01", 39_400],
    ["2026-12-02", 34_700],
    ["2026-12-03", 27_480],
  ],
  asOf: "2026-12-04T11:00:00.000Z",
});

export const CONVERSATIONS: readonly Conversation[] = [
  {
    id: "handoff",
    title: "Shopify orders stopped on Saturday",
    source: { kind: "people" },
    people: ["priya", "dev"],
    unread: ["dev"],
    done: [],
    entries: [
      {
        kind: "message",
        id: "h1",
        from: { person: "priya", dipper: true },
        at: "2026-12-07T14:41:00.000Z",
        text: "Priya asked why weekend revenue looks low. Shopify orders stop at **2:10 PM on Saturday**, and there are none on Sunday, while the store itself was up.\n\nReloading data takes a developer, so Priya asked me to hand this to you.",
        attached: [
          { kind: "answer", answer: SHOPIFY_ORDERS },
          {
            kind: "link",
            title: "Priya’s conversation with Dipper",
            detail: "6 messages, shared by Priya",
          },
        ],
      },
      {
        kind: "started",
        id: "h2",
        at: "2026-12-07T14:41:00.000Z",
        routine: "Look into data problems",
        owner: "dev",
      },
      {
        kind: "message",
        id: "h3",
        from: { person: "dev", dipper: true },
        at: "2026-12-07T14:44:00.000Z",
        text: "Priya’s Dipper is right. The Shopify load timed out three times on Saturday afternoon and stopped trying. Shopify answers normally now, so loading the two missing days again should fix it.",
        request: {
          id: "r-handoff",
          question: "Load December 5 and 6 again?",
          asks: "dev",
          commands: [
            {
              name: "load.history.start",
              input: { load: "shopify", from: "2026-12-05", to: "2026-12-06", reload: true },
              does: "Load Shopify again for Dec 5 to 6, replacing what is there",
            },
          ],
          always: "Allow always lets this routine load Shopify’s past days on later runs without asking.",
          then: {
            allowed:
              "Both days are back. Saturday now has **689 orders** and Sunday has **623**. Priya, your weekend numbers are complete again.",
            refused: "I left the data as it is. Priya, Dev chose not to load these days again yet.",
          },
        },
      },
    ],
  },
  {
    id: "broken-apps",
    title: "Two apps stopped drawing",
    source: { kind: "routine", name: "Broken app check", when: "Weekdays at 8:00 AM" },
    people: ["maya"],
    unread: ["maya"],
    done: [],
    entries: [
      { kind: "run", id: "b0", at: "2026-12-07T13:00:00.000Z", label: "Monday, Dec 7 · 8:00 AM" },
      {
        kind: "message",
        id: "b1",
        from: { person: "maya", dipper: true },
        at: "2026-12-07T13:03:00.000Z",
        text: "Two apps stopped drawing because the channel field got a new name on Friday. I fixed both drafts and checked every component against live data. Nothing else in them changed.",
        attached: [
          { kind: "app", title: "Weekly sales", detail: "Draft · 2 components changed" },
          { kind: "app", title: "Paid acquisition", detail: "Draft · 1 component changed" },
        ],
        request: {
          id: "r-broken",
          question: "Publish both fixes?",
          asks: "maya",
          commands: [
            {
              name: "app.publish",
              input: { app: "weekly-sales", version: 14 },
              does: "Publish Weekly sales, draft version 14",
            },
            {
              name: "app.publish",
              input: { app: "paid-acquisition", version: 6 },
              does: "Publish Paid acquisition, draft version 6",
            },
          ],
          always:
            "Allow always lets this routine publish these two apps on later runs without asking.",
          then: {
            allowed: "Done. What you allowed is live, and I checked that it draws.",
            refused: "I didn’t publish anything. Both drafts are still there if you want to look.",
          },
        },
      },
    ],
  },
  {
    id: "returns",
    title: "Returns jumped to 9.8%",
    source: { kind: "routine", name: "Returns watch", when: "Mondays at 9:00 AM" },
    people: ["maya"],
    unread: ["maya"],
    done: [],
    entries: [
      { kind: "run", id: "t0", at: "2026-12-07T14:00:00.000Z", label: "Monday, Dec 7 · 9:00 AM" },
      {
        kind: "message",
        id: "t1",
        from: { person: "maya", dipper: true },
        at: "2026-12-07T14:02:00.000Z",
        text: "Returns were **9.8%** of orders last week, up from 6.1%. Two things changed that week, and I can’t tell from the totals which one it is.",
        attached: [{ kind: "answer", answer: RETURN_RATE }],
        request: {
          id: "r-returns",
          question: "Which should I look into?",
          asks: "maya",
          choices: [
            {
              label: "The winter jacket restock",
              about: "Sizes and reasons on 214 returned jackets",
              then: "It’s the jackets. **61%** of last week’s extra returns are the restocked winter jacket, and most give “runs small” as the reason. The first batch ran true to size, so this looks like the new supplier’s sizing.",
            },
            {
              label: "The new warehouse",
              about: "Wrong and damaged items by warehouse since Nov 30",
              then: "The new warehouse isn’t the cause. Wrong and damaged items are **1.1%** of its orders, the same as the old one.",
            },
            {
              label: "Both",
              about: "Takes about twice as long",
              then: "It’s the jackets, not the warehouse. **61%** of the extra returns are the restocked winter jacket, mostly “runs small”. The new warehouse’s error rate matches the old one.",
            },
          ],
          then: {
            allowed: "",
            refused: "I’ll leave it. If returns are still high next Monday, I’ll bring it up again.",
          },
        },
      },
    ],
  },
  {
    id: "access",
    title: "Priya wants to open Margins",
    source: { kind: "people" },
    people: ["priya", "maya"],
    unread: ["maya"],
    done: [],
    entries: [
      {
        kind: "message",
        id: "a1",
        from: { person: "priya", dipper: true },
        at: "2026-12-07T14:20:00.000Z",
        text: "Priya is planning the January promotion and needs product margins for it. The Margins app is shared with the finance group, and Priya isn’t in it.",
        attached: [
          {
            kind: "app",
            title: "Margins",
            detail: "Shared with finance",
            only: ["maya", "dev"],
          },
        ],
        request: {
          id: "r-access",
          question: "Add Priya to the finance group?",
          asks: "maya",
          commands: [
            {
              name: "access.edit",
              input: {
                ops: [{ op: "group.add_people", group: "finance", people: ["priya@acme.com"] }],
              },
              does: "Add priya@acme.com to the finance group",
              also: "This lasts until someone removes Priya, and opens everything shared with finance.",
            },
          ],
          then: {
            allowed: "Priya is in the finance group now, and can open Margins.",
            refused: "Maya didn’t add Priya to finance, so Margins stays closed to Priya.",
          },
        },
      },
    ],
  },
  {
    id: "recap",
    title: "Black Friday recap",
    source: { kind: "people" },
    people: ["maya", "priya", "sam", "dev"],
    unread: ["maya", "priya", "dev"],
    done: [],
    entries: [
      {
        kind: "message",
        id: "g1",
        from: { person: "maya", dipper: true },
        at: "2026-12-04T19:05:00.000Z",
        text: "Maya asked me to share the Black Friday weekend with you. Net revenue was **$188,900**, up **14%** on last year. Email was the top channel.",
        attached: [
          { kind: "app", title: "Weekly sales", detail: "Nov 27 to 30" },
          {
            kind: "app",
            title: "Margins",
            detail: "Shared with finance",
            only: ["maya", "dev"],
          },
          { kind: "file", name: "black-friday-by-channel.csv", bytes: 4_210 },
        ],
      },
      {
        kind: "message",
        id: "g2",
        from: { person: "priya", dipper: false },
        at: "2026-12-04T19:31:00.000Z",
        text: "Was email really the top channel? That looks high. @Dipper can you check?",
      },
      {
        kind: "message",
        id: "g3",
        from: { person: "priya", dipper: true },
        at: "2026-12-04T19:32:00.000Z",
        text: "Yes. Email brought in **$61,400**, or 32.5% of the weekend. Paid social was next at $48,700. Half of email’s total came from the Friday morning send.",
      },
      {
        kind: "message",
        id: "g4",
        from: { person: "sam", dipper: false },
        at: "2026-12-07T13:48:00.000Z",
        text: "Nice! @Maya could we get the same thing for Cyber Monday before the 11:00 call?",
      },
    ],
  },
  {
    id: "briefing",
    title: "Net revenue down 22.9%, but weekend orders are missing",
    source: { kind: "routine", name: "Monday sales briefing", when: "Mondays at 9:00 AM" },
    people: ["maya"],
    unread: ["maya"],
    done: [],
    entries: [
      { kind: "run", id: "s0", at: "2026-11-30T14:00:00.000Z", label: "Monday, Nov 30 · 9:00 AM" },
      {
        kind: "message",
        id: "s1",
        from: { person: "maya", dipper: true },
        at: "2026-11-30T14:01:00.000Z",
        text: "Net revenue was **$265,100** last week, up 21.4% with Black Friday in it. Orders rose 18.9%.",
      },
      { kind: "run", id: "s2", at: "2026-12-07T14:00:00.000Z", label: "Monday, Dec 7 · 9:00 AM" },
      {
        kind: "message",
        id: "s3",
        from: { person: "maya", dipper: true },
        at: "2026-12-07T14:01:00.000Z",
        text: "Net revenue was **$204,300** last week, down 22.9% from Black Friday week.\n\n**Some of that drop isn’t real.** Shopify orders are missing from Saturday afternoon on. Wait for those days before you share this number.",
        attached: [{ kind: "app", title: "Weekly sales", detail: "Nov 30 to Dec 6" }],
      },
    ],
  },
  {
    id: "alert",
    title: "Net revenue fell under $30,000",
    source: { kind: "alert", name: "Daily net revenue under $30,000" },
    people: ["maya"],
    unread: [],
    done: [],
    entries: [
      {
        kind: "message",
        id: "l1",
        from: { person: "maya", dipper: true },
        at: "2026-12-04T11:05:00.000Z",
        text: "Net revenue on Thursday, Dec 3 was **$27,480**, under your limit of $30,000.",
        attached: [
          { kind: "answer", answer: DAILY_REVENUE },
          { kind: "link", title: "Daily net revenue under $30,000", detail: "Your alert" },
        ],
      },
    ],
  },
];
