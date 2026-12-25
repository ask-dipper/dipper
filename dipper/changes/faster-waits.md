- The Data page and other lists of loads open in about a fifth of the time, since Dipper asks
  Dagster for every load's latest runs together. Looking at warehouse tables and running SQL take
  about a third of the time, since Cube no longer compiles your whole model first. Cube also starts
  compiling a new metric as you save its draft, and the changed model as you publish it, so the
  preview and the next page rarely wait for it. A page reuses the custom components it already
  downloaded. Upgrade step: none.
