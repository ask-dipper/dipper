- Breaking: the command `app.slides.check` is gone. `app.check` now lists a slide deck's problems, such
  as text that overflows or overlaps, under `slides`, and Dipper sees them after every change it makes
  to a deck. Upgrade step: call `app.check` in scripts and in your own skills, with `draft: true` for a
  deck's draft.
