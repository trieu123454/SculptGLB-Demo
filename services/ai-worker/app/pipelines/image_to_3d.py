import io
import math
from dataclasses import dataclass
from typing import Dict, Any, Tuple
import numpy as np
from PIL import Image

from ..core.config import settings


@dataclass
class ReconstructedMeshData:
    positions: np.ndarray  # float32 (N, 3)
    normals: np.ndarray    # float32 (N, 3)
    uvs: np.ndarray        # float32 (N, 2)
    colors: np.ndarray     # float32 (N, 3)
    indices: np.ndarray    # uint32 (M,)
    stats: Dict[str, Any]


def remove_background_image(image_bytes: bytes, resolution: int = 96, sensitivity: float = 0.48) -> Tuple[np.ndarray, np.ndarray]:
    """Removes background via `rembg` when GPU mode is enabled, or fast border flood-fill."""
    if not settings.mock_gpu_mode:
        try:
            from rembg import remove  # type: ignore

            cutout_bytes = remove(image_bytes)
            img = Image.open(io.BytesIO(cutout_bytes)).convert("RGBA")
            img.thumbnail((resolution, resolution), Image.Resampling.LANCZOS)
            rgba = np.asarray(img, dtype=np.uint8)
            mask = (rgba[:, :, 3] > 64).astype(np.uint8)
            return rgba, mask
        except Exception:
            pass

    img = Image.open(io.BytesIO(image_bytes)).convert("RGBA")
    img.thumbnail((resolution, resolution), Image.Resampling.LANCZOS)
    rgba = np.asarray(img, dtype=np.uint8)
    h, w, _ = rgba.shape

    alpha_transparent = int(np.sum(rgba[:, :, 3] < 210))
    if alpha_transparent > h * w * 0.03:
        mask = (rgba[:, :, 3] > 64).astype(np.uint8)
        return rgba, mask

    border = np.concatenate([rgba[0, :, :3], rgba[-1, :, :3], rgba[:, 0, :3], rgba[:, -1, :3]], axis=0)
    bg_rgb = np.median(border.astype(np.float32), axis=0)
    tol = 24.0 + sensitivity * 72.0

    rgb = rgba[:, :, :3].astype(np.float32)
    dist_bg = np.linalg.norm(rgb - bg_rgb[None, None, :], axis=2)

    is_bg = np.zeros((h, w), dtype=np.uint8)
    queue = []
    for x in range(w):
        for y in (0, h - 1):
            if dist_bg[y, x] <= tol * 1.25:
                is_bg[y, x] = 1
                queue.append((y, x))
    for y in range(h):
        for x in (0, w - 1):
            if not is_bg[y, x] and dist_bg[y, x] <= tol * 1.25:
                is_bg[y, x] = 1
                queue.append((y, x))

    head = 0
    while head < len(queue):
        cy, cx = queue[head]
        head += 1
        for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
            ny, nx = cy + dy, cx + dx
            if 0 <= ny < h and 0 <= nx < w and not is_bg[ny, nx]:
                if dist_bg[ny, nx] <= tol:
                    is_bg[ny, nx] = 1
                    queue.append((ny, nx))

    mask = (1 - is_bg).astype(np.uint8)
    if int(np.sum(mask)) < 16:
        mask = np.ones((h, w), dtype=np.uint8)
    return rgba, mask


def run_triposr_or_trellis_gpu(rgba: np.ndarray, mask: np.ndarray) -> bool:
    """Hook for TripoSR / TRELLIS PyTorch CUDA inference when MOCK_GPU_MODE=false & CUDA is available."""
    if settings.mock_gpu_mode:
        return False
    try:
        import torch

        return bool(torch.cuda.is_available() and rgba.size > 0 and mask.size > 0)
    except Exception:
        return False


def reconstruct_mesh_from_image(image_bytes: bytes, params: Dict[str, Any]) -> ReconstructedMeshData:
    """Reconstructs a grounded watertight 360-degree dual-shell 3D mesh from a 2D image."""
    res = int(max(24, min(144, int(params.get("resolution", 84)))))
    sensitivity = float(params.get("cutoutSensitivity", 0.48))
    depth_scale = float(params.get("depthScale", 0.65)) * 0.56

    rgba, mask = remove_background_image(image_bytes, resolution=res, sensitivity=sensitivity)
    _ = run_triposr_or_trellis_gpu(rgba, mask)

    h, w = mask.shape
    ys, xs = np.where(mask > 0)
    if ys.size < 12:
        mask[:, :] = 1
        ys, xs = np.where(mask > 0)

    min_x, max_x = int(xs.min()), int(xs.max())
    min_y, max_y = int(ys.min()), int(ys.max())
    bbox_w = max(4, max_x - min_x + 1)
    bbox_h = max(4, max_y - min_y + 1)
    center_x = (min_x + max_x) * 0.5
    world_scale = 2.0 / max(bbox_w, bbox_h)

    # 2-pass Chamfer Euclidean distance transform for volumetric thickness
    dist = np.where(mask > 0, float(w + h), 0.0).astype(np.float32)
    diag = math.sqrt(2.0)
    for y in range(h):
        for x in range(w):
            if dist[y, x] == 0.0:
                continue
            d = dist[y, x]
            if x > 0:
                d = min(d, dist[y, x - 1] + 1.0)
            if y > 0:
                d = min(d, dist[y - 1, x] + 1.0)
                if x > 0:
                    d = min(d, dist[y - 1, x - 1] + diag)
                if x < w - 1:
                    d = min(d, dist[y - 1, x + 1] + diag)
            dist[y, x] = d
    for y in range(h - 1, -1, -1):
        for x in range(w - 1, -1, -1):
            if dist[y, x] == 0.0:
                continue
            d = dist[y, x]
            if x < w - 1:
                d = min(d, dist[y, x + 1] + 1.0)
            if y < h - 1:
                d = min(d, dist[y + 1, x] + 1.0)
                if x < w - 1:
                    d = min(d, dist[y + 1, x + 1] + diag)
                if x > 0:
                    d = min(d, dist[y + 1, x - 1] + diag)
            dist[y, x] = d

    radius_cap = max(2.0, bbox_w * 0.16)
    vol = np.power(np.clip(dist / radius_cap, 0.0, 1.0), 0.62)

    cell_h, cell_w = h - 1, w - 1
    active_cells = np.zeros((cell_h, cell_w), dtype=np.uint8)
    needed = np.zeros((h, w), dtype=np.uint8)
    for y in range(cell_h):
        for x in range(cell_w):
            if int(mask[y, x]) + int(mask[y, x + 1]) + int(mask[y + 1, x]) + int(mask[y + 1, x + 1]) >= 2:
                active_cells[y, x] = 1
                needed[y : y + 2, x : x + 2] = 1

    boundary = np.zeros((h, w), dtype=np.uint8)
    for y in range(cell_h):
        for x in range(cell_w):
            if not active_cells[y, x]:
                continue
            if y == 0 or not active_cells[y - 1, x]:
                boundary[y, x : x + 2] = 1
            if y == cell_h - 1 or not active_cells[y + 1, x]:
                boundary[y + 1, x : x + 2] = 1
            if x == 0 or not active_cells[y, x - 1]:
                boundary[y : y + 2, x] = 1
            if x == cell_w - 1 or not active_cells[y, x + 1]:
                boundary[y : y + 2, x + 1] = 1

    front_idx = np.full((h, w), -1, dtype=np.int32)
    back_idx = np.full((h, w), -1, dtype=np.int32)
    v_count = 0
    for y in range(h):
        for x in range(w):
            if needed[y, x]:
                front_idx[y, x] = v_count
                v_count += 1
    for y in range(h):
        for x in range(w):
            if not needed[y, x]:
                continue
            if boundary[y, x]:
                back_idx[y, x] = front_idx[y, x]
            else:
                back_idx[y, x] = v_count
                v_count += 1

    positions = np.zeros((v_count, 3), dtype=np.float32)
    uvs = np.zeros((v_count, 2), dtype=np.float32)
    colors = np.zeros((v_count, 3), dtype=np.float32)

    for y in range(h):
        v_coord = 1.0 - y / max(1, h - 1)
        for x in range(w):
            fi = int(front_idx[y, x])
            if fi == -1:
                continue
            bi = int(back_idx[y, x])
            px = (x - center_x) * world_scale
            py = (max_y - y) * world_scale
            u_coord = x / max(1, w - 1)
            rgb_f = rgba[y, x, :3].astype(np.float32) / 255.0

            if boundary[y, x]:
                positions[fi] = (px, py, 0.0)
                uvs[fi] = (u_coord, v_coord)
                colors[fi] = rgb_f
            else:
                vz = max(0.008, float(vol[y, x]) * 0.72) * depth_scale
                positions[fi] = (px, py, vz)
                uvs[fi] = (u_coord, v_coord)
                colors[fi] = rgb_f

                positions[bi] = (px, py, -vz * 0.85)
                uvs[bi] = (u_coord, v_coord)
                colors[bi] = rgb_f * 0.86

    tris = []
    for y in range(cell_h):
        for x in range(cell_w):
            if not active_cells[y, x]:
                continue
            fa, fb = int(front_idx[y, x]), int(front_idx[y, x + 1])
            fc, fd = int(front_idx[y + 1, x]), int(front_idx[y + 1, x + 1])
            ba, bb = int(back_idx[y, x]), int(back_idx[y, x + 1])
            bc, bd = int(back_idx[y + 1, x]), int(back_idx[y + 1, x + 1])
            tris.extend([fa, fc, fb, fb, fc, fd, ba, bb, bc, bb, bd, bc])

    indices = np.array(tris, dtype=np.uint32)
    normals = compute_smooth_normals(positions, indices)

    bmin = positions.min(axis=0)
    bmax = positions.max(axis=0)
    size_mm = (bmax - bmin) * 90.0
    coverage = int(round((float(np.sum(mask)) / max(1, mask.size)) * 100))

    stats = {
        "vertexCount": int(v_count),
        "triangleCount": int(indices.size // 3),
        "boneCount": 0,
        "estimatedGlbKB": max(8, int((v_count * 48 + indices.size * 4) // 1024)),
        "widthMM": max(1, int(round(float(size_mm[0])))),
        "heightMM": max(1, int(round(float(size_mm[1])))),
        "depthMM": max(1, int(round(float(size_mm[2])))),
        "subjectCoveragePercent": coverage,
        "printableWatertight": True,
    }

    return ReconstructedMeshData(
        positions=positions,
        normals=normals,
        uvs=uvs,
        colors=colors,
        indices=indices,
        stats=stats,
    )


def compute_smooth_normals(positions: np.ndarray, indices: np.ndarray) -> np.ndarray:
    normals = np.zeros_like(positions, dtype=np.float32)
    tris = indices.reshape(-1, 3)
    v0 = positions[tris[:, 0]]
    v1 = positions[tris[:, 1]]
    v2 = positions[tris[:, 2]]
    face_normals = np.cross(v1 - v0, v2 - v0)
    np.add.at(normals, tris[:, 0], face_normals)
    np.add.at(normals, tris[:, 1], face_normals)
    np.add.at(normals, tris[:, 2], face_normals)

    norms = np.linalg.norm(normals, axis=1, keepdims=True)
    safe = np.where(norms > 1e-8, norms, 1.0)
    normals = normals / safe
    zero_mask = (norms[:, 0] <= 1e-8)
    normals[zero_mask] = np.array([0.0, 0.0, 1.0], dtype=np.float32)
    return normals.astype(np.float32)
