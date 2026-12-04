# Impeccable design lint in Pi

Start Pi-Bolt from the Dipper repo root and trust the project when prompted. Pi loads
`impeccable.ts` automatically. In an open, trusted session, use `/reload`. The bridge uses the
Impeccable skill installed in `~/.agents/skills/impeccable`, or an `impeccable` launcher on `PATH`.

After a turn with successful `edit` or `write` calls on UI source files, the bridge scans those
files once and sends up to five findings to the agent. A clean scan is silent. The bridge does not
block edits or track changes made through Bash. It does not replace review of the rendered app.

This bridge is separate from the Impeccable hook for Claude Code. To start Pi without project
extensions, use `pi-bolt --no-extensions`. To scan a file manually, run
`impeccable detect path/to/file` with the same launcher.
