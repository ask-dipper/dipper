---
name: template-retention
title: Customer retention
kind: dashboard
description: How many customers come back, month by month.
about: Groups customers by the month they first bought, then follows how many return. Useful for judging whether newer customers stick.
---

Ask how many months to follow each group: 6 or 12.

This needs a customer count, each customer's first purchase month, and the month of later purchases. If the workspace lacks one, say which, and stop before you build anything.

Build, top to bottom:

1. Two KPIs: the share of customers who bought more than once, and new customers last month.
2. A cohort table: a row for each first purchase month, a column for each month after it, and the share of the group that bought in that month. Shade the cells by value.
3. The share who returned within three months, by first purchase month, as a line.

Leave cells for months that haven't ended blank. A group too young to measure isn't a zero.
