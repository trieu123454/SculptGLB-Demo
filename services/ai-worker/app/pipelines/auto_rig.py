import json
import struct
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple
import numpy as np

from .image_to_3d import ReconstructedMeshData

# Exact 18 Canonical Humanoid Bones matching @sculpt-glb/shared-types HUMANOID_18_BONES
HUMANOID_18_BONES: List[str] = [
    "Hips",
    "Spine",
    "Chest",
    "UpperChest",
    "Neck",
    "Head",
    "LeftUpperArm",
    "LeftLowerArm",
    "LeftHand",
    "RightUpperArm",
    "RightLowerArm",
    "RightHand",
    "LeftUpperLeg",
    "LeftLowerLeg",
    "LeftFoot",
    "RightUpperLeg",
    "RightLowerLeg",
    "RightFoot",
]

HUMANOID_18_PARENTS: Dict[str, Optional[str]] = {
    "Hips": None,
    "Spine": "Hips",
    "Chest": "Spine",
    "UpperChest": "Chest",
    "Neck": "UpperChest",
    "Head": "Neck",
    "LeftUpperArm": "UpperChest",
    "LeftLowerArm": "LeftUpperArm",
    "LeftHand": "LeftLowerArm",
    "RightUpperArm": "UpperChest",
    "RightLowerArm": "RightUpperArm",
    "RightHand": "RightLowerArm",
    "LeftUpperLeg": "Hips",
    "LeftLowerLeg": "LeftUpperLeg",
    "LeftFoot": "LeftLowerLeg",
    "RightUpperLeg": "Hips",
    "RightLowerLeg": "RightUpperLeg",
    "RightFoot": "RightLowerLeg",
}

HUMANOID_18_REST_NORM: Dict[str, Tuple[float, float, float]] = {
    "Hips": (0.0, 0.50, 0.0),
    "Spine": (0.0, 0.58, 0.0),
    "Chest": (0.0, 0.67, 0.0),
    "UpperChest": (0.0, 0.76, 0.0),
    "Neck": (0.0, 0.83, 0.0),
    "Head": (0.0, 0.91, 0.0),
    "LeftUpperArm": (-0.18, 0.75, 0.0),
    "LeftLowerArm": (-0.28, 0.60, 0.0),
    "LeftHand": (-0.34, 0.45, 0.0),
    "RightUpperArm": (0.18, 0.75, 0.0),
    "RightLowerArm": (0.28, 0.60, 0.0),
    "RightHand": (0.34, 0.45, 0.0),
    "LeftUpperLeg": (-0.10, 0.46, 0.0),
    "LeftLowerLeg": (-0.11, 0.25, 0.0),
    "LeftFoot": (-0.11, 0.04, 0.04),
    "RightUpperLeg": (0.10, 0.46, 0.0),
    "RightLowerLeg": (0.11, 0.25, 0.0),
    "RightFoot": (0.11, 0.04, 0.04),
}


@dataclass
class AutoRigResult:
    joint_names: List[str]
    parent_indices: List[Optional[int]]
    local_translations: np.ndarray     # (18, 3) float32
    inverse_bind_matrices: np.ndarray  # (18, 16) float32 column-major
    joints_0: np.ndarray               # (V, 4) uint16
    weights_0: np.ndarray              # (V, 4) float32 normalized sum=1.0


def _point_to_segment_dist(pts: np.ndarray, a: np.ndarray, b: np.ndarray) -> np.ndarray:
    ab = b - a
    len_sq = float(np.dot(ab, ab))
    if len_sq < 1e-8:
        return np.linalg.norm(pts - a[None, :], axis=1)
    t = np.clip(np.dot(pts - a[None, :], ab) / len_sq, 0.0, 1.0)
    proj = a[None, :] + t[:, None] * ab[None, :]
    return np.linalg.norm(pts - proj, axis=1)


def auto_rig_humanoid_18(positions: np.ndarray) -> AutoRigResult:
    """Fits 18 Humanoid bones to the 3D mesh bounds and computes normalized 4-bone skin weights."""
    bmin = positions.min(axis=0)
    bmax = positions.max(axis=0)
    span = np.maximum(bmax - bmin, np.array([0.25, 0.5, 0.1], dtype=np.float32))
    cx = float((bmin[0] + bmax[0]) * 0.5)
    min_y = float(bmin[1])
    cz = float((bmin[2] + bmax[2]) * 0.5)

    name_to_idx = {name: i for i, name in enumerate(HUMANOID_18_BONES)}
    world_pos = np.zeros((18, 3), dtype=np.float32)
    parent_indices: List[Optional[int]] = []
    local_translations = np.zeros((18, 3), dtype=np.float32)
    ibm = np.zeros((18, 16), dtype=np.float32)

    for i, bname in enumerate(HUMANOID_18_BONES):
        nx, ny, nz = HUMANOID_18_REST_NORM[bname]
        world_pos[i] = (
            cx + nx * float(span[0]),
            min_y + ny * float(span[1]),
            cz + nz * float(span[1]),
        )
        p_name = HUMANOID_18_PARENTS[bname]
        p_idx = name_to_idx[p_name] if p_name else None
        parent_indices.append(p_idx)

    for i in range(18):
        p_idx = parent_indices[i]
        parent_w = world_pos[p_idx] if p_idx is not None else np.zeros(3, dtype=np.float32)
        local_translations[i] = world_pos[i] - parent_w
        mat = np.eye(4, dtype=np.float32)
        # Column-major translation in indices 12, 13, 14
        flat = mat.reshape(16)
        flat[12] = -world_pos[i, 0]
        flat[13] = -world_pos[i, 1]
        flat[14] = -world_pos[i, 2]
        ibm[i] = flat

    falloff = max(0.08, float(span[1]) * 0.11)
    v_count = positions.shape[0]
    bone_scores = np.zeros((v_count, 18), dtype=np.float32)
    for i in range(18):
        p_idx = parent_indices[i]
        a = world_pos[p_idx] if p_idx is not None else world_pos[i]
        b = world_pos[i]
        dists = _point_to_segment_dist(positions, a, b)
        bone_scores[:, i] = np.exp(-np.square(dists / falloff))

    top4_idx = np.argsort(-bone_scores, axis=1)[:, :4].astype(np.uint16)
    top4_w = np.take_along_axis(bone_scores, top4_idx, axis=1)
    row_sums = np.sum(top4_w, axis=1, keepdims=True)
    safe_sums = np.where(row_sums > 1e-8, row_sums, 1.0)
    weights_0 = (top4_w / safe_sums).astype(np.float32)
    zero_rows = row_sums[:, 0] <= 1e-8
    weights_0[zero_rows] = np.array([1.0, 0.0, 0.0, 0.0], dtype=np.float32)

    return AutoRigResult(
        joint_names=HUMANOID_18_BONES,
        parent_indices=parent_indices,
        local_translations=local_translations,
        inverse_bind_matrices=ibm,
        joints_0=top4_idx,
        weights_0=weights_0,
    )


def compile_rigged_glb(
    name: str,
    mesh: ReconstructedMeshData,
    rig: Optional[AutoRigResult] = None,
    animations: Optional[List[Dict[str, Any]]] = None,
) -> bytes:
    """Packs mesh, optional 18-bone Humanoid skin, and optional AnimationSamplers into binary glTF 2.0 (.glb)."""
    bin_parts: List[bytes] = []
    buffer_views: List[Dict[str, Any]] = []
    accessors: List[Dict[str, Any]] = []
    byte_cursor = 0

    def append_view(arr_bytes: bytes, target: Optional[int] = None) -> int:
        nonlocal byte_cursor
        pad = (4 - (len(arr_bytes) % 4)) % 4
        chunk = arr_bytes + (b"\x00" * pad)
        bv: Dict[str, Any] = {
            "buffer": 0,
            "byteOffset": byte_cursor,
            "byteLength": len(arr_bytes),
        }
        if target is not None:
            bv["target"] = target
        bv_idx = len(buffer_views)
        buffer_views.append(bv)
        bin_parts.append(chunk)
        byte_cursor += len(chunk)
        return bv_idx

    def add_accessor(bv_idx: int, component_type: int, count: int, acc_type: str, min_v=None, max_v=None) -> int:
        acc: Dict[str, Any] = {
            "bufferView": bv_idx,
            "componentType": component_type,
            "count": count,
            "type": acc_type,
        }
        if min_v is not None:
            acc["min"] = min_v
        if max_v is not None:
            acc["max"] = max_v
        idx = len(accessors)
        accessors.append(acc)
        return idx

    v_count = int(mesh.positions.shape[0])
    pmin = [round(float(x), 5) for x in mesh.positions.min(axis=0)]
    pmax = [round(float(x), 5) for x in mesh.positions.max(axis=0)]

    pos_acc = add_accessor(append_view(mesh.positions.astype("<f4").tobytes(), 34962), 5126, v_count, "VEC3", pmin, pmax)
    norm_acc = add_accessor(append_view(mesh.normals.astype("<f4").tobytes(), 34962), 5126, v_count, "VEC3")
    uv_acc = add_accessor(append_view(mesh.uvs.astype("<f4").tobytes(), 34962), 5126, v_count, "VEC2")
    col_acc = add_accessor(append_view(mesh.colors.astype("<f4").tobytes(), 34962), 5126, v_count, "VEC3")
    idx_acc = add_accessor(append_view(mesh.indices.astype("<u4").tobytes(), 34963), 5125, int(mesh.indices.size), "SCALAR")

    attributes: Dict[str, int] = {
        "POSITION": pos_acc,
        "NORMAL": norm_acc,
        "TEXCOORD_0": uv_acc,
        "COLOR_0": col_acc,
    }

    nodes: List[Dict[str, Any]] = []
    scene_nodes: List[int] = [0]
    skins: List[Dict[str, Any]] = []
    mesh_node: Dict[str, Any] = {"name": f"{name}_Mesh", "mesh": 0}
    nodes.append(mesh_node)

    joint_node_by_name: Dict[str, int] = {}
    if rig is not None:
        j_acc = add_accessor(append_view(rig.joints_0.astype("<u2").tobytes(), 34962), 5123, v_count, "VEC4")
        w_acc = add_accessor(append_view(rig.weights_0.astype("<f4").tobytes(), 34962), 5126, v_count, "VEC4")
        attributes["JOINTS_0"] = j_acc
        attributes["WEIGHTS_0"] = w_acc

        ibm_acc = add_accessor(append_view(rig.inverse_bind_matrices.astype("<f4").tobytes()), 5126, 18, "MAT4")
        joint_node_indices: List[int] = []
        base_node_idx = len(nodes)

        for i, bname in enumerate(rig.joint_names):
            node_idx = base_node_idx + i
            joint_node_indices.append(node_idx)
            joint_node_by_name[bname] = node_idx
            t = [round(float(x), 6) for x in rig.local_translations[i]]
            nodes.append({"name": bname, "translation": t, "children": []})

        for i, p_idx in enumerate(rig.parent_indices):
            node_idx = joint_node_indices[i]
            if p_idx is None:
                scene_nodes.append(node_idx)
            else:
                nodes[joint_node_indices[p_idx]].setdefault("children", []).append(node_idx)

        for n in nodes:
            if "children" in n and len(n["children"]) == 0:
                del n["children"]

        skins.append(
            {
                "name": "Humanoid18Skin",
                "inverseBindMatrices": ibm_acc,
                "skeleton": joint_node_indices[0],
                "joints": joint_node_indices,
            }
        )
        mesh_node["skin"] = 0

    gltf_animations: List[Dict[str, Any]] = []
    if animations and joint_node_by_name:
        for anim in animations:
            samplers: List[Dict[str, Any]] = []
            channels: List[Dict[str, Any]] = []
            for track in anim.get("tracks", []):
                bone = track.get("bone")
                if bone not in joint_node_by_name or not track.get("keyframes"):
                    continue
                target_node = joint_node_by_name[bone]
                kfs = track["keyframes"]
                times = np.array([float(k["time"]) for k in kfs], dtype=np.float32)
                rots = np.array([k["rotation"] for k in kfs], dtype=np.float32).reshape(-1, 4)

                t_acc = add_accessor(
                    append_view(times.astype("<f4").tobytes()),
                    5126,
                    len(kfs),
                    "SCALAR",
                    [float(times.min())],
                    [float(times.max())],
                )
                r_acc = add_accessor(append_view(rots.astype("<f4").tobytes()), 5126, len(kfs), "VEC4")
                s_idx = len(samplers)
                samplers.append({"input": t_acc, "output": r_acc, "interpolation": "LINEAR"})
                channels.append({"sampler": s_idx, "target": {"node": target_node, "path": "rotation"}})

            if channels:
                gltf_animations.append({"name": anim.get("name", "MotionClip"), "samplers": samplers, "channels": channels})

    gltf_json: Dict[str, Any] = {
        "asset": {"version": "2.0", "generator": "SculptGLB Python PyTorch AI Worker"},
        "scene": 0,
        "scenes": [{"nodes": scene_nodes}],
        "nodes": nodes,
        "materials": [
            {
                "name": "SculptPBR",
                "pbrMetallicRoughness": {"baseColorFactor": [1.0, 1.0, 1.0, 1.0], "metallicFactor": 0.1, "roughnessFactor": 0.62},
                "doubleSided": False,
            }
        ],
        "meshes": [{"name": name, "primitives": [{"attributes": attributes, "indices": idx_acc, "material": 0}]}],
        "accessors": accessors,
        "bufferViews": buffer_views,
        "buffers": [{"byteLength": byte_cursor}],
    }
    if skins:
        gltf_json["skins"] = skins
    if gltf_animations:
        gltf_json["animations"] = gltf_animations

    json_bytes = json.dumps(gltf_json, separators=(",", ":")).encode("utf-8")
    while len(json_bytes) % 4 != 0:
        json_bytes += b" "
    bin_bytes = b"".join(bin_parts)

    total_len = 12 + 8 + len(json_bytes) + 8 + len(bin_bytes)
    header = struct.pack("<4sII", b"glTF", 2, total_len)
    json_chunk = struct.pack("<II", len(json_bytes), 0x4E4F534A) + json_bytes
    bin_chunk = struct.pack("<II", len(bin_bytes), 0x004E4942) + bin_bytes
    return header + json_chunk + bin_chunk
