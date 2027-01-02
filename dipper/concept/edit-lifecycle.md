# Edit lifecycle

- **Published** apps are files in the client repo. A hub is a file too, saved as a whole with no draft ([hubs](apps.md#hubs)).
- **App drafts** are kept in a file each, outside the client repo, with a version that counts every change. Another editor's change shows on an open page within five seconds. The rest of this page is about app drafts ([below](#app-drafts)).
- **Other drafts,** a metric's, a segment's, a dimension's, a cube's, a Cube view's, who sees a cube, a dbt model's, a pipe's, and a [function's](functions.md#who-writes-them), are kept with versions, and one set of commands serves every kind: `draft.get`, `draft.list`, `draft.preview`, `draft.query` (for running ad-hoc Cube queries across open Cube-model drafts), `draft.publish`, `draft.undo`, and `draft.discard`, each given the draft's kind and name. `draft.undo` puts a draft back to what it held before its last change, and runs again to go back further, up to 20 changes. A publish or a discard clears them. What a preview shows and what a publish does differ by kind, as each page says ([metrics](metrics.md#adding-a-metric), [data stack](data-stack.md#changing-dbt-models), [connectors](connectors.md)). A dimension, a pipe, and a function have no preview: Cube runs a dimension before it is published, a pipe's check shows what it loaded, and `function.run` tries a function's draft. An editor may draft functions, and sees only their own. Besides the chat and the CLI, these drafts are seen, published, and discarded on the page where each kind already lives ([interface](interface.md#drafts-in-the-app)).
- **Publish** validates, serializes to YAML, and commits with a message generated from the op log. Any editor who can see an app publishes it, limited only by Lock ([below](#who-can-edit-and-publish)). No client setting decides who publishes apps.
- **Drift** (the file changed while a draft was open, from the CLI or the repo agent): publish replaces the published app with the draft, so the changes made outside it are lost ([below](#drift)). Review warns first.
- Publish validates, writes the YAML, and commits in the client repo as the person, and doesn't push.
- History is `git log` for the app, and rollback is a revert. Clients never see git.
- `dipper validate` runs as a pre-commit hook and in CI, a developer runs the same checks from any surface with `workspace.validate`, and the server refuses to load an app that doesn't parse.

[Spreadsheet edits](spreadsheets.md#what-needs-review) use the same app permissions. A workbook classifies changes by what they affect before deciding which edits need a draft. A [slide deck](slides.md#saving) has no draft: each change saves at once.

## App drafts

- **One shared draft per app.** Every editor who can edit the app works in the same draft and sees each other's changes live, whether they come from the page, the chat, or external MCP. Two people can't conflict with each other.
- **One app per draft.** A draft holds changes to one app, with the code of its [custom components](custom-components.md#editing-and-publishing) and the functions and tables they use. What it needs from the model is drafted beside it, and a [change set](#change-sets) publishes both. Skills publish on their own, right away, as their page says. A chat that changes two apps opens two drafts.
- **Only editors see drafts.** Viewers see the published app until a publish. A never-published app is visible only to the people its [access](access.md#what-groups-and-scopes-control) allows, which at first is its owner and admins. To anyone else, `app.get` answers for such an app as for one that doesn't exist, so a draft's existence isn't revealed. An editor who may edit it is told it is a draft and pointed to its draft.
- **A dashboard's draft reads open cube drafts.** Its preview uses every open [cube draft](metrics.md) of the cubes it reads, a colleague's too, so both can be checked before either is published. This is for the people who may run `draft.query`, over the drafts they may see. Any other editor's preview reads the published model and names no cube draft.
  - The draft's heading lists the cube drafts in use, and the page draws afresh when one is changed, published, or discarded. A draft that no longer fits the published file, or that Cube can't compile, is left out and the heading says why.
  - Cube answers from a draft model that only those requests can query. The published app and the live model stay as they are.
  - `draft.publish` checks the published model only, so an app that needs a cube draft is refused. A [change set](#change-sets) publishes the two together.
  - Notebooks, custom apps, and spreadsheets read the published model, since what their drafts keep is published with them. So do slide decks.
- **Review** lists each change since the last publish with who made it and when, and shows the page with changed components highlighted. A move or resize marks only the component it names, not the ones that shifted to make room. A changed component is marked by a ring on its card and nothing is added inside it, so the card lays out as it will once published. An editor can undo a single change before publishing.
- **Publish** sends the whole draft. A draft that fails validation can't be published; Review shows the errors, and the agent offers to fix them. A published app's draft with no changes left can't be published, only discarded or changed. A new app can be published empty.
- **Publish can name the draft's version.** `draft.publish` takes the version of the draft the caller read, and refuse when the draft changed since. Version 0 means the app had no draft, however many drafts were discarded before. The in-app agent and the UI must send it, so a person publishes the draft as they saw it ([commands](commands.md)). When the draft changed since, Review shows it as it is now and the person publishes again. The CLI and external MCP may leave it out to publish the draft as it is now.
- **Discard names the version too.** `draft.discard` takes the version of the draft the caller read, as publish does, and refuses when the draft changed since, so nobody throws away a change they didn't see. Review then shows the draft as it is now and the person discards again. The in-app agent and the UI must send it. The CLI and external MCP may leave it out.
- **Old drafts.** Drafts never delete themselves, with one exception: when a publish committed but couldn't clear its draft, the changes the published file already holds leave the draft the next time it opens. Any editor who can publish the app can discard its draft.

### Change sets

Several drafts can be published as one change, so a dashboard goes live with the cube and the metrics it was built on.

- `draft.publish` with `drafts` takes up to 50: any [Cube-model draft](metrics.md) (a cube, an edit or a review of one, a metric, a segment, a dimension, a Cube view or an edit of one, who sees a cube), and the drafts of the dashboards and documents that read them.
- Each draft is planned over the ones before it, and every check its own publish makes still runs. Cube runs the whole set from a draft the live model never holds, and each app is checked against that model.
- All of it lands in one commit, or nothing is written. Any draft that changed since the version named stops the set.
- A set needs the strictest role of anything in it: the right to publish each model draft, and to edit each app.
- An edit of a whole file can't go with another draft that changes the same file.
- dbt models, snapshots, and seeds, pipes, functions, and components are published on their own. A dbt table has to be built before a cube can read it. So are notebooks, custom apps, and spreadsheets, which read the published model.
- `draft.get` names the drafts an app needs, under `cubeDrafts.needed`, when they are all that stops it. It names none the app could do without, such as a colleague's metric on the same cube, and only for someone who may publish them. Review then says what goes with the app, and its button is Publish together.

### Who can edit and publish

- Any editor who sees an app through its groups can edit its draft and publish it. So can anyone it is [shared with by name to edit](access.md#sharing-with-one-person), whatever their role.
- **Locked.** The owner or an admin can lock an app (`locked: true` in its file, [apps](apps.md#app-file)). Then only the owner and admins can edit or publish it, and other editors see it as viewers do. Locking and unlocking commit like a publish.

### Drift

Every editor works in the one shared draft, so the published file changes under a draft only when someone edits it outside Dipper. The draft's changes stay on the file it started from, and publish writes the draft over the published file, with no merge. Review warns first: "The published app changed since this draft began. Publishing replaces those changes with the draft." To keep those changes, discard the draft, or undo the draft's changes one at a time.

The app's settings (title, icon, owner, visibility, lock, archive) are the exception. Their commands commit straight to the file, so a publish keeps them as the file has them now, and a change to them alone isn't drift. A draft with no changes left moves onto the newer file.

### History and restore

- **History** in the app's "⋯" menu lists each publish with who, when, and the generated message, from `git log` (`version.list`). It covers the uninterrupted life of the current app at this path. Moving the folder starts the version list again. Restore uses the same boundary, so an old commit can't restore a different app that once had the same name.
- **Restore** puts an earlier version into the draft (`version.restore`), where it goes through Review and publish like any other change. If the draft already has changes, Restore asks first, saying how many, and the restore names the version of the draft the person was asked about. If the draft changed since, it is refused and Restore asks again about the draft as it is now. A [slide deck](slides.md#saving) has no draft, so Restore saves the earlier version at once, as its newest.

## Roles

Dipper has three roles: viewer, editor, and developer, plus an admin flag. Groups decide what each person can see. Both are described in [access](access.md).
