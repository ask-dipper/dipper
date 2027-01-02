- An app, hub or pipe file that uses a YAML alias with no anchor, such as `title: *t`, is listed with its
  problem instead of breaking the pages that read it. An app edit or a setting that would take out a value
  the file uses again by its anchor is refused, and says so. Upgrade step: none.
- A change to settings goes by what you may do when it is made, not when you asked. Upgrade step: none.
- The first change saved to a client repo that Git has no index for yet works. Upgrade step: none.
