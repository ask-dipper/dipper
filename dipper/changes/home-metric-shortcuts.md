- Breaking: Home no longer has metric shortcuts. **Add** lists each metric once, as a live number
  whose title opens the definition. The upgrade removes shortcuts people already placed, and any
  folder that held nothing else. `home.layout.edit` refuses new ones. Upgrade step: upgrade the
  server and CLI together. The database updates as the server starts or on `stack.migrate`.
