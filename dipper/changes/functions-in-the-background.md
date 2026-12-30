- A saved function can take up to 10 minutes, make 1,000 calls and read 100 MB, up from 1 minute, 100
  calls and 10 MB, wherever you start it: in chat, from the CLI, from Claude or ChatGPT, or in a
  routine. One that takes longer than 20 seconds goes on by itself: you can keep chatting, and the
  result comes when it is ready. Anyone can stop a function they ran, and quick functions don't wait
  for slow ones. `function.run` and `function.apply` then give a run in place of the result, which
  `run.get` reads for 7 days. Upgrade step: in a script that calls the CLI, add `--wait` to
  `function run` and `function apply`.
