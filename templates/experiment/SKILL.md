---
name: template-experiment
title: Experiment readout
kind: notebook
teams: [marketing]
description: Did the test work, and how sure are we?
about: Compares two groups and reports the difference with its uncertainty, in plain words.
---

Ask what the test was meant to change, and where to find who saw which version. That's often in the testing tool, so if no table has it, ask which one ran the test and offer to connect it. Meanwhile they can paste each group's size and result, which is enough for most of these steps.

Add these steps:

1. How many people were in each group, and whether the split matches the one that was planned. If it's far off, say the result can't be trusted yet.
2. The main number for each group.
3. The difference with its 95% interval, in Python. Use a method that suits the number: one for shares, or one for averages such as order value.
4. A chart of the difference and its range, with a line at zero.
5. A short summary in plain words. If the range includes zero, say the test didn't show a clear difference.

Decide the main number before looking at results. Call anything else you find an idea for the next test.
