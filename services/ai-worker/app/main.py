from typing import Any, Dict, Optional
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel

from .core.config import settings
from .worker import process_image_to_3d_task, process_text_to_motion_task

app = FastAPI(
    title="SculptGLB Tier-3B GPU AI Worker",
    version="2.0.0",
    description="PyTorch/CUDA Inference Worker: Background Removal, 3D Reconstruction, 18-Bone Auto-Rig, and Text-to-Motion GLB Baking",
)


class ImageTo3DRequest(BaseModel):
    jobId: str = "job3d"
    name: str = "SculptGLB Character"
    storageKey: str
    autoRig: bool = True
    params: Dict[str, Any] = {}


class TextToMotionRequest(BaseModel):
    jobId: str = "jobmot"
    prompt: str
    glbKey: Optional[str] = None
    durationSec: float = 2.5


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "ok": True,
        "service": "sculptglb-ai-worker",
        "mockGpuMode": settings.mock_gpu_mode,
        "storageMode": settings.storage_mode,
    }


@app.post("/internal/image-to-3d")
def internal_image_to_3d(req: ImageTo3DRequest) -> Dict[str, Any]:
    try:
        return process_image_to_3d_task(req.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"Storage object missing: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/internal/text-to-motion")
def internal_text_to_motion(req: TextToMotionRequest) -> Dict[str, Any]:
    try:
        return process_text_to_motion_task(req.model_dump())
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=f"GLB object missing: {exc}") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
