- Breaking: a source's first schedule is now one of its settings. `source.set` adds it, and
  `source.schedule.add` is gone. Upgrade step: in scripts, send
  `{"source": …, "settings": {"schedule": {"refresh": "daily"}}}` to `source.set`. A routine that was
  allowed to add a schedule asks once more.
