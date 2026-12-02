import json
from datetime import datetime, timezone
from typing import Any, Dict

from .core.config import settings
from .core.storage import StorageClient
from .pipelines.auto_rig import auto_rig_humanoid_18, compile_rigged_glb
from .pipelines.image_to_3d import reconstruct_mesh_from_image
from .pipelines.text_to_motion import embed_motion_into_glb, synthesize_motion_clip

storage = StorageClient(settings)


def process_image_to_3d_task(payload: Dict[str, Any]) -> Dict[str, Any]:
    job_id = str(payload.get("jobId", "job3d"))
    name = str(payload.get("name", "SculptGLB Character"))
    storage_key = str(payload["storageKey"])
    auto_rig = bool(payload.get("autoRig", True))
    params = dict(payload.get("params") or {})

    img_bytes = storage.read_bytes(storage_key)
    mesh = reconstruct_mesh_from_image(img_bytes, params)
    rig = auto_rig_humanoid_18(mesh.positions) if auto_rig else None
    if rig is not None:
        mesh.stats["boneCount"] = len(rig.joint_names)

    glb_bytes = compile_rigged_glb(name=name, mesh=mesh, rig=rig)
    mesh.stats["estimatedGlbKB"] = max(1, len(glb_bytes) // 1024)

    out_filename = f"{job_id}.glb"
    glb_key = f"outputs/{out_filename}"
    storage.write_bytes(glb_key, glb_bytes, content_type="model/gltf-binary")

    return {
        "asset": {
            "id": f"asset-{job_id}",
            "jobId": job_id,
            "name": name,
            "glbKey": glb_key,
            "downloadUrl": f"/api/files/outputs/{out_filename}",
            "byteLength": len(glb_bytes),
            "rigged": rig is not None,
            "boneCount": len(rig.joint_names) if rig is not None else 0,
            "animationNames": [],
            "stats": mesh.stats,
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }
    }


def process_text_to_motion_task(payload: Dict[str, Any]) -> Dict[str, Any]:
    job_id = str(payload.get("jobId", "jobmot"))
    prompt = str(payload.get("prompt", "wave hello"))
    duration_sec = float(payload.get("durationSec", 2.5))
    glb_key = payload.get("glbKey")

    motion_clip = synthesize_motion_clip(prompt, duration_sec=duration_sec)
    asset = None

    if glb_key:
        src_glb = storage.read_bytes(str(glb_key))
        updated_glb = embed_motion_into_glb(src_glb, motion_clip)
        out_filename = f"{job_id}-animated.glb"
        out_key = f"outputs/{out_filename}"
        storage.write_bytes(out_key, updated_glb, content_type="model/gltf-binary")
        asset = {
            "id": f"asset-{job_id}",
            "jobId": job_id,
            "name": f"Animated ({motion_clip['name']})",
            "glbKey": out_key,
            "downloadUrl": f"/api/files/outputs/{out_filename}",
            "byteLength": len(updated_glb),
            "rigged": True,
            "boneCount": 18,
            "animationNames": [motion_clip["name"]],
            "stats": {
                "vertexCount": 0,
                "triangleCount": 0,
                "boneCount": 18,
                "estimatedGlbKB": max(1, len(updated_glb) // 1024),
                "widthMM": 84,
                "heightMM": 168,
                "depthMM": 42,
                "subjectCoveragePercent": 35,
                "printableWatertight": True,
            },
            "createdAt": datetime.now(timezone.utc).isoformat(),
        }

    return {"motionClip": motion_clip, "asset": asset}


def run_redis_consumer() -> None:
    """Listens on Redis queue `ai-worker:tasks` and publishes progress to `sculptglb:job-progress`."""
    import redis  # type: ignore

    client = redis.Redis.from_url(settings.redis_url, decode_responses=True)
    print(f"[ai-worker] Connected to Redis at {settings.redis_url}, waiting for GPU tasks...")
    while True:
        item = client.blpop("ai-worker:tasks", timeout=5)
        if not item:
            continue
        _, raw_payload = item
        task = json.loads(raw_payload)
        job_id = task.get("jobId", "unknown")
        task_type = task.get("type", "image-to-3d")
        try:
            res = (
                process_image_to_3d_task(task)
                if task_type == "image-to-3d"
                else process_text_to_motion_task(task)
            )
            client.publish(
                "sculptglb:job-progress",
                json.dumps(
                    {
                        "jobId": job_id,
                        "type": task_type,
                        "status": "completed",
                        "progress": 100,
                        "stageMessage": "Hoàn tất xử lý GPU!",
                        "asset": res.get("asset"),
                        "motionClip": res.get("motionClip"),
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                ),
            )
        except Exception as exc:
            client.publish(
                "sculptglb:job-progress",
                json.dumps(
                    {
                        "jobId": job_id,
                        "type": task_type,
                        "status": "failed",
                        "progress": 0,
                        "stageMessage": str(exc),
                        "error": str(exc),
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    }
                ),
            )
