---
title: How Dipper builds a pipeline
for: everyone
commands: []
---

# How Dipper builds a pipeline

When you ask “How many orders did we get last week?”, the answer comes from data
that has already traveled a long way: out of Shopify, into your own database,
through a clean-up step and into a definition of what “an order” means. That
route is called a **pipeline**.

You don’t need to build one to use Dipper. But knowing the stages helps you
understand where a number comes from and what to check when one looks off.

![Data moves through four stages — Connect, Load, Shape, and Define — backed by three separate homes: your workspace Git repo, your warehouse, and a separate access key store.](diagram:pipeline-stages)

1. **Connect.** Dipper gets access to a tool, such as Shopify, with an access
   key.
2. **Load.** The tool’s data is copied into your **warehouse**, the database
   your reports read. At this point it’s every order, as Shopify records it.
3. **Shape.** Raw data becomes a tidy table with one row per thing you count:
   one row per order, in your time zone and currency.
4. **Define.** You choose which numbers people can ask for and how to break
   them down, such as order count by day and by channel.

After that, anyone can [ask about the number](ask-a-question.md) or
[put it on a dashboard](build-an-app.md).

Developers build pipelines (mostly by describing what they want in chat), and
admins decide who sees the resulting metrics — an admin who also builds needs
the developer role too. Everyone can watch which loads ran, what’s running now
and how fresh the data is.

## Build one, stage by stage

Each stage has its own guide. Work through them in order for a new tool:

1. [Connect a tool](connect-a-tool.md) from Dipper’s library. If yours isn’t
   there, [build a connector](build-a-connector.md).
2. [Load the data](load-data.md) into your warehouse. For data stored by day,
   such as orders, begin with [a history load](load-history.md) to bring in the
   past.
3. [Schedule a refresh](schedules.md), unless you’d rather run loads by hand.
4. [Shape the rows into a reporting table](shape-tables.md).
5. [Make the table chartable](make-it-chartable.md) by defining its numbers.
6. [Check freshness](freshness.md) and [inspect tables and lineage on the Data page](browse-data.md).

For the most common case, Shopify orders and revenue, [Set up Shopify sales](shopify-sales.md)
covers shaping and defining with ready-made definitions.

Loads, tests and builds take turns. [Runs and the queue](runs-and-the-queue.md)
explains what’s running and why something is waiting.

## Where everything is kept

A pipeline keeps three things in three places.

- **Settings live in your workspace’s files.** Which tools are connected, each
  connector you built, each table’s definition and each number’s definition are
  saved in a repository that belongs to your brand. Every change is recorded
  with the name of the person who made it, so it can be reviewed and reversed.
- **Data lives in your warehouse.** Dipper answers questions only through the
  numbers you’ve defined. It doesn’t read raw tables directly.
- **Access keys live apart from both.** You enter a key in a secure form, and
  only the loads can read it. A key never goes into chat or into your files.

## Troubleshooting

- **Dipper says loading isn’t set up.** Loading runs on a separate service
  called [Pipelines](https://github.com/ask-dipper/pipelines). Without it,
  Dipper can still answer questions about data already in your warehouse, but
  it can’t connect tools or load. Whoever hosts your workspace sets this up.
- **A load or build failed.** See [Troubleshoot a run](when-something-goes-wrong.md).
- **A number looks wrong but nothing failed.** Start with [what the metric counts](metrics.md)
  and [where the number came from](sources.md).
