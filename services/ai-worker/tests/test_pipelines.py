import io
import json
import struct
import sys
import unittest
from pathlib import Path

from fastapi.testclient import TestClient
from PIL import Image, ImageDraw

WORKER_ROOT = Path(__file__).resolve().parents[1]
if str(WORKER_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKER_ROOT))

from app.main import app  # noqa: E402
from app.pipelines.auto_rig import HUMANOID_18_BONES, auto_rig_humanoid_18, compile_rigged_glb  # noqa: E402
from app.pipelines.image_to_3d import reconstruct_mesh_from_image  # noqa: E402
from app.pipelines.text_to_motion import embed_motion_into_glb, synthesize_motion_clip  # noqa: E402


def _make_sample_png_bytes(size: int = 48) -> bytes:
    img = Image.new("RGBA", (size, size), (15, 35, 80, 255))
    draw = ImageDraw.Draw(img)
    # Head, torso, and legs silhouette
    draw.ellipse((18, 4, 30, 14), fill=(210, 175, 130, 255))
    draw.rectangle((14, 15, 34, 30), fill=(180, 110, 80, 255))
    draw.rectangle((16, 31, 22, 44), fill=(90, 80, 70, 255))
    draw.rectangle((26, 31, 32, 44), fill=(90, 80, 70, 255))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    return buf.getvalue()


def _parse_glb_json(glb_bytes: bytes) -> dict:
    magic, version, total_len = struct.unpack("<4sII", glb_bytes[:12])
    assert magic == b"glTF"
    assert version == 2
    assert total_len == len(glb_bytes)
    j_len, j_type = struct.unpack("<II", glb_bytes[12:20])
    assert j_type == 0x4E4F534A
    return json.loads(glb_bytes[20 : 20 + j_len].decode("utf-8").strip())


class TestAiWorkerPipelines(unittest.TestCase):
    def test_health_endpoint(self) -> None:
        client = TestClient(app)
        resp = client.get("/health")
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertTrue(body["ok"])
        self.assertEqual(body["service"], "sculptglb-ai-worker")

    def test_full_image_to_3d_autorig_and_text_to_motion_glb(self) -> None:
        png = _make_sample_png_bytes(48)
        mesh = reconstruct_mesh_from_image(png, {"resolution": 48, "depthScale": 0.65})
        self.assertGreater(mesh.stats["vertexCount"], 100)
        self.assertGreater(mesh.stats["triangleCount"], 100)

        rig = auto_rig_humanoid_18(mesh.positions)
        self.assertEqual(len(rig.joint_names), len(HUMANOID_18_BONES))
        self.assertEqual(len(rig.joint_names), 18)
        # Verify normalized skin weights sum to 1.0
        row_sums = rig.weights_0.sum(axis=1)
        self.assertTrue(all(abs(float(s) - 1.0) < 1e-4 for s in row_sums[:64]))

        rigged_glb = compile_rigged_glb("TestWarrior", mesh, rig)
        gltf = _parse_glb_json(rigged_glb)
        self.assertEqual(len(gltf["skins"]), 1)
        self.assertEqual(len(gltf["skins"][0]["joints"]), 18)

        motion_clip = synthesize_motion_clip("đi bộ rồi vẫy tay chào", duration_sec=2.4)
        self.assertGreaterEqual(len(motion_clip["tracks"]), 3)
        animated_glb = embed_motion_into_glb(rigged_glb, motion_clip)
        anim_gltf = _parse_glb_json(animated_glb)
        self.assertEqual(len(anim_gltf.get("animations", [])), 1)
        self.assertGreaterEqual(len(anim_gltf["animations"][0]["channels"]), 3)


if __name__ == "__main__":
    unittest.main()
