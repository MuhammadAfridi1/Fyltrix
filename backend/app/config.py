"""Settings. Each can be changed with an environment variable, e.g. FYLTRIX_MAX_FILE_MB=200."""
import tempfile
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="FYLTRIX_")

    host: str = "127.0.0.1"
    port: int = 8765
    # Every API call must carry this token. The desktop shell creates a new one at each start.
    token: str = ""
    # Allows an empty token. Only for development in a browser.
    dev: bool = False
    data_dir: Path = Path(tempfile.gettempdir()) / "fyltrix"
    ui_dir: Path | None = None

    max_batch: int = 10
    max_file_mb: int = 200
    max_total_mb: int = 4096
    max_megapixels: int = 150
    max_pdf_pages: int = 1000
    retention_minutes: int = 60

    workers: int = 3
    timeout_seconds: int = 180
    office_timeout_seconds: int = 300
    worker_memory_mb: int = 2048


settings = Settings()
