import os
from dataclasses import dataclass
from pathlib import Path

MONOREPO_ROOT = Path(__file__).resolve().parents[4]


@dataclass(frozen=True)
class WorkerSettings:
    redis_url: str
    s3_endpoint: str
    s3_access_key: str
    s3_secret_key: str
    s3_bucket: str
    storage_mode: str
    storage_dir: Path
    mock_gpu_mode: bool
    port: int


def load_settings() -> WorkerSettings:
    raw_storage = os.getenv("STORAGE_DIR", "./storage")
    storage_path = Path(raw_storage)
    if not storage_path.is_absolute():
        storage_path = (MONOREPO_ROOT / storage_path).resolve()

    return WorkerSettings(
        redis_url=os.getenv("REDIS_URL", "redis://localhost:6379"),
        s3_endpoint=os.getenv("S3_ENDPOINT", "http://localhost:9000"),
        s3_access_key=os.getenv("S3_ACCESS_KEY", "minioadmin"),
        s3_secret_key=os.getenv("S3_SECRET_KEY", "minioadmin"),
        s3_bucket=os.getenv("S3_BUCKET", "sculptglb"),
        storage_mode=os.getenv("STORAGE_MODE", "local").lower(),
        storage_dir=storage_path,
        mock_gpu_mode=os.getenv("MOCK_GPU_MODE", "true").lower() != "false",
        port=int(os.getenv("AI_WORKER_PORT", "8000")),
    )


settings = load_settings()
