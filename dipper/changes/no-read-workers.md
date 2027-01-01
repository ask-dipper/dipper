- Breaking: the `DIPPER_READ_WORKERS` setting is gone, and the web server answers every read itself.
  It was off by default, and made queries slower and memory use higher. Upgrade step: remove
  `DIPPER_READ_WORKERS` from your settings if you set it. Left in, it does nothing.
