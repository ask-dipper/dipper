- Opening a cube to a new group keeps back a metric that reads a column another cube on the mart
  hides from that group, also when it reads the column through another metric or dimension.
  Upgrade step: if you opened such a cube to a new group before, check what that group sees.
- Removing a cube keeps the views written in its file, and removing a cube or a join works when the
  first metric Cube would run is hidden. Upgrade step: none.
- A cube can move to another mart or table when its key dimension isn't named after its column, and
  can go back to a key of several columns it had before. Upgrade step: none.
- When Cube's reply is cut off or takes too long, Dipper asks again or says so, not that the reply
  couldn't be read. Upgrade step: none.
