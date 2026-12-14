---
title: Use an app template
for: everyone
commands: [catalogue.list, template.get, template.use, template.create, template.share, app.edit, app.check, app.publish, request.preview, request.send]
---

# Use an app template

A template gives you a dashboard layout that already works, so you don’t start
from a blank page. Preview it with sample data, use it to start a private draft,
then tell Dipper which of your own numbers go where.

**Who can do this:** Anyone can preview a template they have access to. Editors and developers
can use one to start an app, or make a template of their own.

## Start from a template

1. Open **Discover → App templates** and choose a layout. Try changing the
   period to see how it behaves. The numbers in the preview are sample data,
   so don’t expect them to match your sales.
2. Choose **Use template**, then open the new draft in **Apps**. The layout is
   there but it isn’t showing your data yet. Ask Dipper to connect the
   [metrics](metrics.md) you want. For example:

   > Use orders placed for the count and net revenue for the sales chart.
   > Make both follow the date filter.

3. Check that the numbers look like yours, then
   [review the draft and publish it](build-an-app.md).

## Make a template for your team

If you’ve built a dashboard other teams could reuse, turn its layout into
a template. Choose **New app template**. Start from the layout of a published app
you can open, or from up to three metric labels. Check the title, labels and
preview. The template starts private. To let others use it, choose **Review
sharing**, then **Share with workspace**. **Stop sharing** makes it private again.

## What a template carries over

A template carries the layout, the labels and the period you picked. It leaves
behind everything specific to the original: the sample values, who has access,
the connected data, any written commentary and its Context notes. The original
app stays as it was.

Sharing a template shares the layout only. The dashboard you make from it is
yours until you [share that](share-an-app.md) too.

## Troubleshooting

- **No Use template button?** Starting an app takes an editor or developer.
  Check [your role](access.md).
- **There’s a table where you expected a driver tree.** The table is
  a placeholder. A driver tree, a chart that breaks one number into the numbers
  that produce it, appears once you connect the metrics.
- **The template needs data you don’t have.** [Request developer help](discover.md#request-developer-help)
  to get the source or metric set up before you try to publish.
