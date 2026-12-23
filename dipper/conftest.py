"""Settings for every Python test."""

import os
import time

# Each client has its own time zone, so tests run in one with daylight saving time, not UTC.
os.environ["TZ"] = "America/New_York"
time.tzset()
