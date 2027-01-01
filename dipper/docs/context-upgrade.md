# Upgrade from before Dipper 0.18.0

Dipper 0.18.0 is the last release that converts an older database and client repo. Later releases start from its tables. They refuse an older database and change nothing in it.

1. Move the client to `v0.18.0` and follow [its upgrade guide](https://github.com/ask-dipper/dipper/blob/v0.18.0/dipper/docs/context-upgrade.md) to the end.
2. Run its `stack.migrate` and confirm that it returns `to: 65`. This also brings in old Home layouts, alerts and AI keys kept in files.
3. Move to the newer release and run `stack.migrate` again, or start its web server.
