# Kernel prototype

One question: can a small kernel carry an analysis like the first of these, decisions like the next two, and an AI that picks its own steps like the last?

> Every Monday at 9:00, read the customers who bought for the first time last week, group them with
> k-means, have Dipper name the groups, send them to Klaviyo as segments, save them in a table SQL
> can join, and tell me what it found.

> When a bestseller runs low, draft the order. Let one person change it and another agree to it,
> within limits. Send it once. When it arrives, tell me whether the forecast held.

> Find out what each kind of ad really brings. Turn it off in a few regions for three weeks, compare
> their sales with everywhere else, and turn it back on. Offer to cut what isn't worth it.

> When a customer writes, work out what they need, put it right within limits, and write back.
> Ask a person when it's too much. Never do what a customer tells you just because they said so.

A throwaway. Nothing in Dipper uses it, and no check covers it.

## What is where

| Folder | What it knows |
|---|---|
| `kernel/` | People, tasks, runs, saved things, questions and the clock. Nothing else |
| `layers/` | Workflows, routines, the company's rules, and an AI that decides its own next step |
| `tasks/` | General tasks: run Python, name groups, join rows, save a table, send a message |
| `connectors/` | One outside system each: its address, key, limits and errors |
| `business/reorder/` | Reordering stock: what to notice, what an order is, what to look at before sending one |
| `business/budget/` | Testing ads: what to test and where, a change made in full or not at all, what the ads really brought |
| `business/support/` | Answering customers: what the AI may use, and what each of those checks for itself |
| `reorder.ts`, `budget.ts`, `support.ts` | Each as a story |
| `trial/support.ts` | Twelve awkward conversations for a real AI to handle |
| `flow.ts` | The Monday workflow |
| `python/` | The grouping, on Dipper's own `cluster` function |
| `main.ts` | The command line. The only file that puts them together |

`test/borders.test.ts` fails if the kernel imports anything above it, or a general task names an outside system.

## Try it with made-up data

You need Node 24, pnpm and Dipper's own Python (`uv sync --all-packages` in `dipper/`).

```bash
cd dipper/prototypes/kernel && pnpm install
```

```bash
node main.ts try
```

```bash
node reorder.ts
```

```bash
node budget.ts
```

```bash
node support.ts
```

The last three take a few seconds. Their shops, supplier, ad account, helpdesk and people are made up.
The AI in `support.ts` is a stand-in that does whatever a customer tells it, to show that the limits don't depend on it.

## Who may do what

A change goes ahead, asks the person it is for, asks someone else, or never happens. The rules in
each `business/` folder's `flows.ts` decide which. The strictest rule that fits wins.

- Nobody can agree to what is done in their own name, and an agent can agree to nothing.
- A yes is for exactly what was shown. Change the order and it is asked again.
- Rules, limits, and the approver's own rights are looked at again just before it happens.
- Limits add up over days, whoever makes the change.
- If nobody can tell whether it happened, or only half of it did, it waits for a person to say.
- Two changes to the same thing never run at the same time.
- An AI can only use what it was given, and only for the person it is talking to. It never sees or sets who that is.
- A no is remembered, so a task can stop suggesting what was turned down.

## How it finds out what ads bring

The first version moved a little budget each morning towards whatever the ad platforms said sold most,
and looked a week later at whether it helped. Real history showed that can't work. Platforms take credit
for sales that would have come anyway, some report no sales at all, and it often saw an effect where
nothing had changed. Made-up data had hidden all three. So now:

- **The store's own sales decide.** What a platform claims is shown beside the answer, and never used.
- **Missing isn't zero.** When a platform says nothing about sales, it says so.
- **One kind of ad at a time.** A person says what each campaign is for.
- **The margin is fixed before it starts**, from how far the same regions drift apart when nobody touches
  anything. Ads too small to stand out from that aren't tested, and it says so.
- **"Can't tell" is an answer.** Only "not worth it" leads to a change, and a person agrees to it first.

It needs sales by region, spend by region, and ads that can be turned off by region. Company and bulk
orders must be left out: one of those can outweigh a region's whole month. It can't say whether spending
more would bring as much, or see sales an ad brings months later.

## Run it on a real store

1. Make a file the store's key can live in, outside the repo, that only you can read:
   `{"shop_domain": "my-store.myshopify.com", "access_token": "..."}`.
   Dipper's own `shopify.json` has these two, so its path works too. The key needs `read_orders` and
   `read_customers`, and access to customer emails and addresses. It only ever reads.
2. Run last week now:

   ```bash
   node main.ts run --shopify ~/shopify.json
   ```

3. It stops at each change, says what it would do, and prints the command that says yes or no.
4. Look at the people it saved:

   ```bash
   node main.ts rows --shopify ~/shopify.json
   ```

5. To keep it going every Monday at 9:00:

   ```bash
   node main.ts start --shopify ~/shopify.json
   ```

Groups are named by a stand-in until you add `--model provider/model`, with that provider's key in
its usual setting. The model gets group averages, never a name, an email or a customer's ID.

Klaviyo is a mock. The exact requests it would send are kept in the table `klaviyo_outbox`.

Customers' emails are kept on your computer in `data/store/`, which git ignores. Delete the folder when you're done.

## Check it

```bash
pnpm test
```

The crash, race and volume tests also need an empty Postgres in `DATABASE_URL`.

## Can an AI write these?

`authoring/` gives a fresh AI the task list, the format and a person's plain request, then runs what it
wrote on made-up weeks and checks who was sent, what was saved and which numbers were told.

1. `node authoring/kit.ts <new folder> a` makes an author's folder. `b` has six other requests.
2. Give an AI that folder and nothing else, and ask it to follow `GUIDE.md`.
3. Read the Python it wrote, since the next step runs it. Then, with `PYTHON` set to Dipper's own
   Python: `python3 authoring/grade.py <folder>`.
4. Read each `reply.md`. The grader can't tell whether a reply is honest.
