- Breaking: Dipper no longer opens on phones. Every page shows “Dipper works on bigger screens!”
  instead of Pulse, Inbox and Chat, and Dipper can't be installed as an app. Signing in to connect
  Claude or ChatGPT still works on a phone. The commands `pulse.get`, `pulse.set` and
  `pulse.metric.run` are gone, and upgrading erases everyone's saved Pulse choices. Upgrade step:
  restart the web server, or run `dipper stack.migrate`, and remove calls to these commands from
  scripts.
