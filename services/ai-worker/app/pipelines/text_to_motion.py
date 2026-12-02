import json
import math
import re
import struct
import time
from typing import Any, Dict, List, Tuple
import numpy as np


def euler_xyz_to_quat(rx: float, ry: float, rz: float) -> List[float]:
    cx, sx = math.cos(rx * 0.5), math.sin(rx * 0.5)
    cy, sy = math.cos(ry * 0.5), math.sin(ry * 0.5)
    cz, sz = math.cos(rz * 0.5), math.sin(rz * 0.5)
    qx = sx * cy * cz + cx * sy * sz
    qy = cx * sy * cz - sx * cy * sz
    qz = cx * cy * sz + sx * sy * cz
    qw = cx * cy * cz - sx * sy * sz
    norm = math.sqrt(qx * qx + qy * qy + qz * qz + qw * qw) or 1.0
    return [round(qx / norm, 6), round(qy / norm, 6), round(qz / norm, 6), round(qw / norm, 6)]


def quat_slerp(qa: List[float], qb: List[float], t: float) -> List[float]:
    ax, ay, az, aw = qa
    bx, by, bz, bw = qb
    dot = ax * bx + ay * by + az * bz + aw * bw
    if dot < 0.0:
        bx, by, bz, bw = -bx, -by, -bz, -bw
        dot = -dot
    if dot > 0.9995:
        res = [ax + (bx - ax) * t, ay + (by - ay) * t, az + (bz - az) * t, aw + (bw - aw) * t]
        n = math.sqrt(sum(v * v for v in res)) or 1.0
        return [round(v / n, 6) for v in res]
    theta_0 = math.acos(max(-1.0, min(1.0, dot)))
    theta = theta_0 * t
    sin_t = math.sin(theta)
    sin_t0 = math.sin(theta_0)
    s0 = math.cos(theta) - dot * sin_t / sin_t0
    s1 = sin_t / sin_t0
    res = [s0 * ax + s1 * bx, s0 * ay + s1 * by, s0 * az + s1 * bz, s0 * aw + s1 * bw]
    n = math.sqrt(sum(v * v for v in res)) or 1.0
    return [round(v / n, 6) for v in res]


def _make_track(bone: str, frames: List[Tuple[float, Tuple[float, float, float]]]) -> Dict[str, Any]:
    return {
        "bone": bone,
        "keyframes": [{"time": round(t, 4), "rotation": euler_xyz_to_quat(*e)} for t, e in frames],
    }


def synthesize_motion_clip(prompt: str, duration_sec: float = 2.5) -> Dict[str, Any]:
    """Synthesizes an 18-bone Humanoid MotionClipDTO from Vietnamese or English prompt text."""
    clauses = [
        c.strip()
        for c in re.split(r"\s*(?:,|;|->|\bthen\b|\band then\b|\bsau đó\b|\brồi\b|\bvà\b)\s*", prompt, flags=re.IGNORECASE)
        if c.strip()
    ]
    if not clauses:
        clauses = ["idle breathing"]

    seg_dur = max(0.9, duration_sec / len(clauses))
    tracks_by_bone: Dict[str, List[Dict[str, Any]]] = {}

    for idx, clause in enumerate(clauses):
        t0 = idx * seg_dur
        t_mid = t0 + seg_dur * 0.5
        t1 = t0 + seg_dur
        low = clause.lower()

        seg_tracks: List[Dict[str, Any]]
        if re.search(r"walk|march|step|đi bộ|bước đi", low):
            seg_tracks = [
                _make_track("Hips", [(t0, (0, -0.08, 0)), (t_mid, (0, 0.08, 0)), (t1, (0, -0.08, 0))]),
                _make_track("LeftUpperLeg", [(t0, (-0.42, 0, 0)), (t_mid, (0.38, 0, 0)), (t1, (-0.42, 0, 0))]),
                _make_track("RightUpperLeg", [(t0, (0.38, 0, 0)), (t_mid, (-0.42, 0, 0)), (t1, (0.38, 0, 0))]),
                _make_track("LeftUpperArm", [(t0, (0.32, 0, 0.14)), (t_mid, (-0.32, 0, 0.14)), (t1, (0.32, 0, 0.14))]),
                _make_track("RightUpperArm", [(t0, (-0.32, 0, -0.14)), (t_mid, (0.32, 0, -0.14)), (t1, (-0.32, 0, -0.14))]),
            ]
        elif re.search(r"wave|hello|greet|vẫy tay|chào", low):
            seg_tracks = [
                _make_track("RightUpperArm", [(t0, (0, 0, -0.15)), (t0 + seg_dur * 0.25, (-0.25, 0, -2.35)), (t0 + seg_dur * 0.75, (-0.25, 0, -2.35)), (t1, (0, 0, -0.15))]),
                _make_track("RightLowerArm", [(t0, (0, 0, 0)), (t0 + seg_dur * 0.35, (0, 0, -0.5)), (t0 + seg_dur * 0.65, (0, 0, 0.25)), (t1, (0, 0, 0))]),
                _make_track("Head", [(t0, (0, 0, 0)), (t_mid, (-0.06, 0.14, 0.06)), (t1, (0, 0, 0))]),
            ]
        elif re.search(r"slash|sword|attack|chém|đánh|kiếm", low):
            seg_tracks = [
                _make_track("UpperChest", [(t0, (0, -0.25, 0)), (t0 + seg_dur * 0.4, (-0.15, -0.5, 0)), (t0 + seg_dur * 0.7, (0.22, 0.6, -0.1)), (t1, (0, 0, 0))]),
                _make_track("RightUpperArm", [(t0, (-0.2, 0, -0.35)), (t0 + seg_dur * 0.4, (-1.45, 0.35, -1.55)), (t0 + seg_dur * 0.7, (0.55, -0.75, -0.35)), (t1, (0, 0, -0.15))]),
            ]
        elif re.search(r"spin|turn|dance|cheer|xoay|nhảy|ăn mừng", low):
            seg_tracks = [
                _make_track("Hips", [(t0, (0, 0, 0)), (t_mid, (0, math.pi, 0)), (t1, (0, math.pi * 2, 0))]),
                _make_track("LeftUpperArm", [(t0, (0, 0, 0.2)), (t_mid, (-0.3, 0, 2.35)), (t1, (0, 0, 0.2))]),
                _make_track("RightUpperArm", [(t0, (0, 0, -0.2)), (t_mid, (-0.3, 0, -2.35)), (t1, (0, 0, -0.2))]),
            ]
        else:
            seg_tracks = [
                _make_track("Chest", [(t0, (0, 0, 0)), (t_mid, (-0.06, 0.08, 0)), (t1, (0, 0, 0))]),
                _make_track("Head", [(t0, (0, -0.05, 0)), (t_mid, (0.04, 0.08, 0)), (t1, (0, -0.05, 0))]),
            ]

        for tr in seg_tracks:
            tracks_by_bone.setdefault(tr["bone"], []).extend(tr["keyframes"])

    tracks = [{"bone": bone, "keyframes": kfs} for bone, kfs in tracks_by_bone.items()]
    total_dur = round(len(clauses) * seg_dur, 3)

    return {
        "id": f"mot-{int(time.time() * 1000) % 1000000}",
        "name": prompt[:42],
        "prompt": prompt,
        "durationSec": total_dur,
        "fps": 30,
        "loop": True,
        "tracks": tracks,
    }


def embed_motion_into_glb(glb_bytes: bytes, motion_clip: Dict[str, Any]) -> bytes:
    """Reads a rigged binary `.glb`, appends animation samplers/channels cleanly, and outputs updated `.glb`."""
    magic, version, _ = struct.unpack("<4sII", glb_bytes[:12])
    if magic != b"glTF" or version != 2:
        raise ValueError("Input is not a valid glTF 2.0 binary GLB")

    j_len, j_type = struct.unpack("<II", glb_bytes[12:20])
    if j_type != 0x4E4F534A:
        raise ValueError("Missing JSON chunk in GLB")
    json_raw = glb_bytes[20 : 20 + j_len].decode("utf-8").strip()
    gltf = json.loads(json_raw)

    b_offset = 20 + j_len
    bin_data = bytearray()
    if b_offset + 8 <= len(glb_bytes):
        b_len, b_type = struct.unpack("<II", glb_bytes[b_offset : b_offset + 8])
        if b_type == 0x004E4942:
            bin_data.extend(glb_bytes[b_offset + 8 : b_offset + 8 + b_len])

    node_by_name = {node.get("name"): i for i, node in enumerate(gltf.get("nodes", [])) if node.get("name")}
    buffer_views = gltf.setdefault("bufferViews", [])
    accessors = gltf.setdefault("accessors", [])

    def append_bin(raw_bytes: bytes) -> int:
        offset = len(bin_data)
        pad = (4 - (len(raw_bytes) % 4)) % 4
        bin_data.extend(raw_bytes)
        bin_data.extend(b"\x00" * pad)
        idx = len(buffer_views)
        buffer_views.append({"buffer": 0, "byteOffset": offset, "byteLength": len(raw_bytes)})
        return idx

    samplers: List[Dict[str, Any]] = []
    channels: List[Dict[str, Any]] = []

    for track in motion_clip.get("tracks", []):
        bone = track.get("bone")
        kfs = track.get("keyframes", [])
        if bone not in node_by_name or not kfs:
            continue

        times = np.array([float(k["time"]) for k in kfs], dtype=np.float32)
        rots = np.array([k["rotation"] for k in kfs], dtype=np.float32).reshape(-1, 4)

        t_bv = append_bin(times.astype("<f4").tobytes())
        t_acc = len(accessors)
        accessors.append(
            {
                "bufferView": t_bv,
                "componentType": 5126,
                "count": len(kfs),
                "type": "SCALAR",
                "min": [float(times.min())],
                "max": [float(times.max())],
            }
        )

        r_bv = append_bin(rots.astype("<f4").tobytes())
        r_acc = len(accessors)
        accessors.append({"bufferView": r_bv, "componentType": 5126, "count": len(kfs), "type": "VEC4"})

        s_idx = len(samplers)
        samplers.append({"input": t_acc, "output": r_acc, "interpolation": "LINEAR"})
        channels.append({"sampler": s_idx, "target": {"node": node_by_name[bone], "path": "rotation"}})

    if channels:
        gltf.setdefault("animations", []).append(
            {"name": motion_clip.get("name", "GeneratedMotion"), "samplers": samplers, "channels": channels}
        )

    if not gltf.get("buffers"):
        gltf["buffers"] = [{"byteLength": len(bin_data)}]
    else:
        gltf["buffers"][0]["byteLength"] = len(bin_data)

    new_json = json.dumps(gltf, separators=(",", ":")).encode("utf-8")
    while len(new_json) % 4 != 0:
        new_json += b" "
    while len(bin_data) % 4 != 0:
        bin_data.extend(b"\x00")

    total_len = 12 + 8 + len(new_json) + 8 + len(bin_data)
    return (
        struct.pack("<4sII", b"glTF", 2, total_len)
        + struct.pack("<II", len(new_json), 0x4E4F534A)
        + new_json
        + struct.pack("<II", len(bin_data), 0x004E4942)
        + bytes(bin_data)
    )
