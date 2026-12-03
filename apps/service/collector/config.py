"""Settings for filtering (per scan) and for the long-running runner (from env)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path

from .compat import UTC

SERVICE_DIR = Path(__file__).resolve().parent.parent
REPO_ROOT = SERVICE_DIR.parent.parent
DATA_DIR = SERVICE_DIR / "data"


@dataclass(frozen=True)
class Settings:
    """Filter settings passed explicitly to every adapter (no module globals)."""

    roles: str = "software-ai"  # software-ai | engineering | all
    workplace: str = "remote"  # remote | any
    since: datetime | None = None  # UTC lower bound for publication; None = any date
    allow_undated: bool = False

    @classmethod
    def window(cls, days: int, **kwargs) -> Settings:
        return cls(since=datetime.now(UTC) - timedelta(days=days), **kwargs)


def _int(name: str, default: int) -> int:
    try:
        return int(os.environ.get(name, default))
    except ValueError:
        return default


@dataclass(frozen=True)
class RunnerConfig:
    database_url: str
    typesense_host: str
    typesense_port: int
    typesense_protocol: str
    typesense_api_key: str
    workers: int
    days: int
    max_catch_up_days: int
    hot_interval_min: int
    warm_interval_min: int
    cold_interval_min: int
    roles: str
    workable_global_hours: int
    discover_hours: int
    host_interval_ms: int
    max_boards: int

    @classmethod
    def from_env(cls) -> RunnerConfig:
        load_env_files()
        return cls(
            database_url=os.environ.get("DATABASE_URL", "mongodb://127.0.0.1:27017/ResumeBuilder"),
            typesense_host=os.environ.get("TYPESENSE_HOST", "localhost"),
            typesense_port=_int("TYPESENSE_PORT", 8118),
            typesense_protocol=os.environ.get("TYPESENSE_PROTOCOL", "http"),
            typesense_api_key=os.environ.get("TYPESENSE_API_KEY", "dev-typesense-key"),
            workers=min(64, max(1, _int("COLLECT_WORKERS", 32))),
            days=max(1, _int("COLLECT_DAYS", 3)),
            # Catch-up starts at the newest collected posting, never more than this many days back.
            max_catch_up_days=max(1, _int("MAX_CATCH_UP_DAYS", 3)),
            hot_interval_min=max(5, _int("HOT_INTERVAL_MIN", 30)),
            warm_interval_min=max(15, _int("WARM_INTERVAL_MIN", 240)),
            cold_interval_min=max(30, _int("COLD_INTERVAL_MIN", 720)),
            roles=os.environ.get("COLLECT_ROLES", "software-ai"),
            workable_global_hours=max(1, _int("WORKABLE_GLOBAL_INTERVAL_H", 6)),
            discover_hours=max(1, _int("DISCOVER_INTERVAL_H", 24)),
            host_interval_ms=max(0, _int("HOST_MIN_INTERVAL_MS", 100)),
            max_boards=max(0, _int("COLLECT_MAX_BOARDS", 0)),
        )


def load_env_files() -> None:
    """Backend .env is the shared source; apps/service/.env may override."""
    try:
        from dotenv import load_dotenv
    except ImportError:  # pragma: no cover - dependency is in requirements.txt
        return
    load_dotenv(REPO_ROOT / "apps" / "backend" / ".env", override=False)
    # Addresses discovered at startup (e.g. Typesense via the WSL IP); .env wins.
    load_dotenv(REPO_ROOT / ".dev" / "infra.env", override=False)
    load_dotenv(SERVICE_DIR / ".env", override=True)
