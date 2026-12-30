---
name: template-exceptions-desk
title: Exceptions desk
kind: custom
teams: [operations, finance, sales]
description: Orders that went wrong, until someone fixes them.
about: A shared list of records that break a rule you set, such as paid but not shipped. People fix each one from the list, and it clears when it’s done.
---

Ask what goes wrong most often, how they find out today, and what they do about it. Turn the answer into one or two rules in their own words, such as "paid more than 5 days ago and not shipped". If a rule needs data that isn't here, ask which tool knows it and offer to connect it, and start with a rule that works now.

Run each rule before you build, and tell the person how many records it finds. If it's more than the team could work through, tighten the rule together, or show the most costly first.

Build a page with two parts:

- **The list:** each record that breaks a rule, with what's wrong in plain words, oldest first. Filters for rule, owner and status, with a count of those still open.
- **The details:** the facts behind it, its owner, notes with who wrote each and when, and the buttons that fix it.

For each rule, ask what fixes it, who does that and where, and work out the button together. For an order that hasn't shipped, it could be:

- A ticket or a message to the warehouse, with the order and how long it has waited.
- A file of every late order, in the layout the warehouse takes.
- A change in the store or the help desk, such as a tag or a refund.

Show the record and any amount before anything goes. Beside it put "Ignore", which asks for a reason. For a fix made by hand elsewhere, use "Mark as fixed".

Keep the rules' numbers, such as the 5 days, in the app's Settings. Store the owner, status and notes in the app's own shared table, keyed by the rule and the record's ID. Read the records live. When a record no longer breaks its rule, move it to "Cleared" by itself and keep its notes. If one marked fixed still breaks the rule after the next load of data, open it again and say so. Show when the data last loaded.

Offer a routine that tells the team when new ones come in.
