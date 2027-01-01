- Charts, tables and KPIs on a slide are now Dipper's own, drawn as on a dashboard, with its colors,
  number formats, comparisons and events, on the page and in PDF, PNG and PowerPoint files.
  Upgrade step: none.
- A slide deck shows its filters above the slides, and a downloaded file uses the values picked there.
  Upgrade step: none.
- Breaking: slides take a `component` element in place of `chart`, `number` and `table`, and a deck's
  `frozen` no longer holds rows. Upgrade step: ask Dipper to rebuild those elements in each deck as
  components, and freeze the deck again.
- Breaking: frozen numbers and slide pictures are kept in Dipper's database, so freezing and adding a
  picture need one. Each person sees only the frozen numbers their access allows. Upgrade step: set up
  Dipper's database if you haven't.
- **Add image** on a slide now picks a picture from your computer, and a PowerPoint file's charts,
  tables and pictures stay after a reload. Upgrade step: none.
- Only admins change a workspace's slide themes and layouts, and new workspaces start with one neutral
  theme. Upgrade step: none.
- Dipper can use your company's own slide layouts when it builds a deck. Upgrade step: none.
