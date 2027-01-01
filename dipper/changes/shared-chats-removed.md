- Breaking: shared chats are gone, so each chat has one owner and always runs with their access. As
  Dipper starts, chats people shared go back to their owners. Coworkers lose them, and whatever a
  coworker had asked for there stops. Coworkers' old messages stay, and Auto stays off in those
  chats. A chat whose owner has left is removed. Someone taken off `access.yaml` through Dipper has
  their chats deleted. `conversation.invite`, `conversation.people`, `conversation.person.remove`,
  `conversation.leave`, `person.list` and the `chat.sharing` setting no longer exist, and
  `access.edit` returns `leftBehind` in place of `sharedChats`. Share a dashboard or a notebook
  instead. Upgrade step: remove those commands from your scripts. A `chat` section left in
  `dipper.config.yaml` is ignored.
