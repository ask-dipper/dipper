- `dipper mcp` now answers every request an agent sends to a Dipper on another machine. A reply that
  held no answer, such as a proxy's page, left the agent waiting. Upgrade step: none.
- `dipper login` says when an earlier sign-in couldn't be ended, and `dipper logout` refuses a second
  address in place of ignoring it. Upgrade step: none.
- The CLI removes control characters from a server's error before printing it, so the text can't drive
  your terminal. It also gives a plain error for a `DIPPER_TOKEN` with a line break in it, and for
  `--out -` when the program reading it stops early. Upgrade step: none.
