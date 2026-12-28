"""Private state files and locks for rotating OAuth credentials."""

import os
import threading
import uuid
from pathlib import Path
from stat import S_ISREG

MAX_TOKEN_FILE_BYTES = 64 * 1024
_LOCKS_GUARD = threading.Lock()
_LOCKS: dict[Path, threading.Lock] = {}


def thread_lock(path: Path) -> threading.Lock:
    if path.is_symlink():
        raise ValueError(f"{path.name}: lock file must not be a symlink")
    key = path.resolve()
    with _LOCKS_GUARD:
        lock = _LOCKS.get(key)
        if lock is None:
            lock = threading.Lock()
            _LOCKS[key] = lock
        return lock


def mkdir_private(base: Path, parts: tuple[str, ...]) -> Path:
    current = base
    current.mkdir(parents=True, exist_ok=True, mode=0o700)
    for part in parts:
        current = current / part
        current.mkdir(exist_ok=True, mode=0o700)
    return current


def _fsync_dir(folder: Path) -> None:
    fd = os.open(folder, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def atomic_write(path: Path, data: bytes) -> None:
    """Write ``data`` to a fresh 0o600 temp file, fsync, replace, fsync dir."""
    tmp = path.parent / f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "wb") as handle:
            _ = handle.write(data)
            handle.flush()
            os.fsync(handle.fileno())
        os.replace(tmp, path)
        _fsync_dir(path.parent)
    except BaseException:
        if tmp.exists():
            tmp.unlink(missing_ok=True)
        raise


def check_regular_private(path: Path, stem: str) -> bytes:
    """Open without following symlinks and verify regular file, 0o600, size."""
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW)
    except OSError:
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    try:
        info = os.fstat(fd)
        if (
            not S_ISREG(info.st_mode)
            or info.st_nlink != 1
            or info.st_mode & 0o777 != 0o600
            or info.st_size > MAX_TOKEN_FILE_BYTES
        ):
            raise ValueError
        with os.fdopen(fd, "rb") as handle:
            fd = -1
            return handle.read()
    except (OSError, ValueError):
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    finally:
        if fd >= 0:
            os.close(fd)


def open_lock(path: Path, stem: str) -> int:
    try:
        fd = os.open(path, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
    except OSError:
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        ) from None
    info = os.fstat(fd)
    if not S_ISREG(info.st_mode) or info.st_nlink != 1 or info.st_mode & 0o777 != 0o600:
        os.close(fd)
        raise ValueError(
            f"{stem}: {path.name} must be an unlinked regular file with mode 0600"
        )
    return fd
