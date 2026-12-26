- Ask Dipper in chat to set up an API key for another tool. It looks up how the tool's API works and
  shows a secure form with everything but the key filled in. Once you save the key, Dipper tries it
  with one read and carries on by itself, as it now does after a source's key too. Upgrade step: none.
- A key for functions can carry other headers its API wants on every request, such as a version.
  Upgrade step: none.
- Requests to outside APIs and MCP servers now say they come from Dipper. Tools such as Squarespace
  refused them with a 403, even with a valid key. Upgrade step: none.
