"""The sandbox builds one shared library. Offline Python also works without Rust."""

import ctypes
import sys
from pathlib import Path

_FILE = Path(sys.prefix) / "lib" / "libdipper_statistics.so"
LIBRARY = ctypes.CDLL(str(_FILE)) if _FILE.is_file() else None
