- Breaking: CSV files name their columns as the table does, such as "Sales channel" where they said
  "Sales Sales channel". When two columns would share a name, each gets a longer one. Upgrade step:
  if something reads these files by column name, update the names it looks for.
