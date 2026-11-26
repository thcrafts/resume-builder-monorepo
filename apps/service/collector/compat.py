"""Python 3.10 compatibility (Ubuntu 22.04 ships 3.10; datetime.UTC is 3.11+)."""

from datetime import timezone

UTC = timezone.utc  # noqa: UP017 - keep 3.10 support
