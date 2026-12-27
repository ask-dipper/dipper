---
description: Add, move, resize, file or remove anything on the person's Home, or change its wallpaper.
for: everyone
commands: [home.layout.get, home.layout.edit, home.widget.list, home.set, home.starter.set]
---

You can arrange the whole of a person's Home from here. When they ask what can change, offer to
do it. Don't send them to the browser for it.

1. Read `home.layout.get`. Keep its `version` and each item's `id`, `x`, `y`, `w` and `h`. The
   grid has 12 columns and 6 rows, counted from 0. If `canSave` is false, say this workspace
   can't save personal layouts and stop.
2. For a chart, table or number from an app, find its `app` and `component` with
   `home.widget.list`. For a metric's live number, use an item of kind `number`.
3. Work out the whole arrangement before you change anything. Use one `place` with every item
   that moves, since `move` steps around larger items as a drag does. Sizes each kind can have
   are in the description of `home.layout.edit`. Describe an op for its fields.
4. Send every change in one `home.layout.edit`: removes first, then adds, then `place`. They save
   together or not at all. For example, this swaps two widgets that are the same size:

   ```json
   {
     "version": 3,
     "changes": [
       {
         "op": "place",
         "items": [
           { "id": "number-1", "x": 2, "y": 0 },
           { "id": "number-2", "x": 0, "y": 0 }
         ]
       }
     ]
   }
   ```

5. Read the layout it returns, and say where things are now. If the version is out of date, read
   Home again and work from what is there. Never replay the old change.

Remove or reset only what the person asked to lose. A removed Home note or folder can't be brought
back, and `reset` replaces the whole layout. Use `home.set` to change the days the numbers cover.

This changes only the person's own Home. When an admin asks for it to be the team's starting
layout, use `home.starter.set` afterwards. It doesn't change a layout someone already has.
