---
name: returns-check
description: Check return rates by product and reason against the trailing 90 days. Use when someone asks about returns, refunds, or which products come back most.
output:
  - { name: product, type: string, about: The product's title }
  - { name: reason, type: string, about: The return reason }
  - { name: rate, type: number, about: The period's return rate as a fraction }
  - { name: trailing_rate, type: number, about: The rate over the 90 days before the period }
---

1. Query the return rate by product and by return reason for the period the person names, or
   last week when they name none.
2. Compare each with its rate over the trailing 90 days before the period.
3. Returns arrive weeks after an order, so say which recent weeks aren't complete yet.
4. List the products and reasons whose rate rose most, and leave out ones with too few orders
   to tell.
5. Close with the products and reasons whose rate rose most.
