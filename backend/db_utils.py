"""Shared SQLite connection helper.

Enables WAL journaling and a busy timeout on every connection so concurrent
readers/writers don't immediately fail with "database is locked" when the app
serves multiple users. WAL is a persistent property of the database file, so
setting it here (from any connection) makes it stick; busy_timeout is
per-connection and must be applied on each connect.
"""
import sqlite3

# How long (ms) a connection waits for a lock before raising "database is locked".
BUSY_TIMEOUT_MS = 10_000


def connect(db_name: str, timeout: float = 10.0) -> sqlite3.Connection:
    """Open a SQLite connection with WAL + busy_timeout applied."""
    conn = sqlite3.connect(db_name, timeout=timeout)
    try:
        conn.execute("PRAGMA journal_mode=WAL")
        conn.execute(f"PRAGMA busy_timeout={BUSY_TIMEOUT_MS}")
    except sqlite3.Error:
        # Never let PRAGMA setup prevent a usable connection.
        pass
    return conn
