- Breaking: The label on numbers worked out beyond your team's metrics now reads **Custom calculation**
  instead of Not governed. On a card it shows only while you hover, and opens to one sentence on how
  the numbers were worked out, which Dipper writes when it builds the card (`how` on a dataset and on
  `answer.chart`). A card whose dataset has no sentence yet uses the first one of its function's own
  description. `label` in function and script results, and the end of a CSV's file name, use the new
  words. Upgrade step: in a custom app, change code that compares `label` with "Not governed".
