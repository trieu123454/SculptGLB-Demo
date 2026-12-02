from pathlib import Path
from typing import Optional
from .config import WorkerSettings, settings


class StorageClient:
    """Reads/writes image uploads and `.glb` outputs via local shared storage or S3/MinIO."""

    def __init__(self, cfg: WorkerSettings = settings) -> None:
        self.cfg = cfg
        for sub in ("uploads", "outputs", "temp"):
            (self.cfg.storage_dir / sub).mkdir(parents=True, exist_ok=True)
        self._s3 = None

    def _get_s3_client(self):
        if self._s3 is None:
            import boto3  # type: ignore

            self._s3 = boto3.client(
                "s3",
                endpoint_url=self.cfg.s3_endpoint,
                aws_access_key_id=self.cfg.s3_access_key,
                aws_secret_access_key=self.cfg.s3_secret_key,
            )
        return self._s3

    def _safe_local_path(self, key: str) -> Path:
        clean = Path(key.lstrip("/"))
        target = (self.cfg.storage_dir / clean).resolve()
        if not str(target).startswith(str(self.cfg.storage_dir)):
            raise ValueError(f"Unsafe storage key path: {key}")
        target.parent.mkdir(parents=True, exist_ok=True)
        return target

    def read_bytes(self, key: str) -> bytes:
        if self.cfg.storage_mode == "s3":
            s3 = self._get_s3_client()
            resp = s3.get_object(Bucket=self.cfg.s3_bucket, Key=key)
            return resp["Body"].read()
        path = self._safe_local_path(key)
        return path.read_bytes()

    def write_bytes(self, key: str, data: bytes, content_type: Optional[str] = None) -> str:
        if self.cfg.storage_mode == "s3":
            s3 = self._get_s3_client()
            extra = {"ContentType": content_type} if content_type else {}
            s3.put_object(Bucket=self.cfg.s3_bucket, Key=key, Body=data, **extra)
            return key
        path = self._safe_local_path(key)
        path.write_bytes(data)
        return key
