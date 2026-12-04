---
title: How Dipper builds a pipeline
for: everyone
commands: []
---

# How Dipper builds a pipeline

A pipeline takes data from a tool you use, such as Shopify or a help desk, and turns it into
numbers you can chart and ask about. This page is the whole path. Each step has a page of its own.

## What you get

At the end, the tool's data is in your warehouse. People can ask Dipper about it and put it on an
app. You can refresh it by hand or, when the tool supports it, set it to refresh on its own.

## Who can do it

Developers build pipelines. An admin manages people, groups, and who sees what, and builds only if
they also have the developer role. Everyone can watch: the loads, what is running, and how fresh
the data is.

## Steps

| Step | What happens | What you have afterwards | Page |
| --- | --- | --- | --- |
| 1 | Connect the tool, or build a connector for it | Dipper can reach the tool | [Connect a tool](connect-a-tool.md), [Build a connector](build-a-connector.md) |
| 2 | Load the data once | The tool's raw rows are in your warehouse | [Load data](load-data.md) |
| 3 | Choose how to refresh | The data refreshes on a schedule or when you start a load | [Schedules](schedules.md), [Load data](load-data.md) |
| 4 | Shape the rows into a table | A clean table with one row for each thing, such as each order | [Shape tables](shape-tables.md) |
| 5 | Make the table chartable | Numbers people can ask for and chart | [Make it chartable](make-it-chartable.md) |
| 6 | Check it is fresh | Answers say how up to date they are | [Freshness](freshness.md) |

Loads, tests, and builds each wait their turn. [Runs and the queue](runs-and-the-queue.md) explains
what is running and why something waits.

## What changes and where

- **Your brand's Dipper repo** holds every setting: which tools are connected, each connector you
  built, each table's definition, and each chartable number. Every change is saved there under the
  name of the person who made it, so it can be reviewed and undone.
- **Your warehouse** holds the data itself. Dipper reads it only through the chartable numbers,
  never directly.
- **A tool's key** is entered in a form and kept where only the loads can read it. It never goes
  into the chat or the repo.

## If it goes wrong

- **Dipper says something isn't set up.** Loading runs on [Pipelines](https://github.com/ask-dipper/pipelines),
  a separate service. A workspace without it can still answer questions about data that is already
  in the warehouse, but can't connect tools or load. Whoever hosts your Dipper sets this up.
- **Anything else.** See [When something goes wrong](when-something-goes-wrong.md).
