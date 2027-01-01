- Breaking: long-running work is gone. The commands `run.start`, `run.update` and `run.note` are
  removed, as are Home's **In progress** bar and widget, and a chat plan no longer carries across
  conversations. Long-running work still open is stopped, and `dipper.note()` in a saved function now
  does nothing. Upgrade step: restart the web server, or run `dipper stack.migrate`, and stop calling
  the three commands from your own scripts.
