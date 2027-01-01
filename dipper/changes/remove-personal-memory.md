- Breaking: Dipper no longer learns personal preferences or suggests routines and skills for repeated
  work, and **upgrading permanently erases everyone's saved preferences and memory and suggestion
  choices**. The commands `memory.list`, `memory.learn`, `memory.edit`, `memory.undo`,
  `memory.forget`, `memory.receipt`, `memory.block.remove`, `discovery.consent.get`,
  `discovery.consent.set`, `discovery.suggestions` and `discovery.dismiss` are gone, with **About
  you** on **What Dipper knows**. Old conversations keep their words, and so do database backups.
  Upgrade step: back up the database first if you need to keep anything, run `stack.migrate`, and
  remove calls to these commands from scripts.
