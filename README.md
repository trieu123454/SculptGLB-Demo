# SculptGLB

Hệ thống **3-Tier Enterprise Architecture** hoàn chỉnh cho quy trình khép kín:
**Ảnh 2D → Mô hình 3D (.glb) → Auto-Rigging (18 Khớp Humanoid) → Text-to-Motion → Xuất `.glb` hoàn chỉnh.**

## Kiến trúc 3 Tầng (Monorepo Workspaces)

```text
├── apps/
│   ├── web/            # [Tầng 1A - TypeScript] React + Vite + Three.js + Web Worker (WASM)
│   └── gateway/        # [Tầng 1B - TypeScript] Hono API Gateway, Upload Storage & SSE Stream
├── services/
│   ├── orchestrator/   # [Tầng 2  - TypeScript] BullMQ Worker, Job State Machine & Drizzle PostgreSQL
│   └── ai-worker/      # [Tầng 3B - Python]     PyTorch/CUDA FastAPI Worker (3D + 18-Bone Rig + Motion)
├── packages/
│   ├── shared-types/   # [TypeScript] DTO & 18-Bone Humanoid Contract dùng chung
│   └── wasm-engine/    # [Tầng 3A - Rust->WASM] Mesh Bounding Box (mm), Surface Area, SLERP & Two-Bone IK
├── infra/
│   ├── docker-compose.yml  # Redis 7, PostgreSQL 16, MinIO (S3 local)
│   └── Dockerfile.gpu      # NVIDIA CUDA 12.1 + PyTorch AI Worker container
└── storage/                # Local dev storage (uploads / outputs / temp)
```

## Khởi chạy hệ thống

1. **Hạ tầng (Redis, PostgreSQL, MinIO):**
   ```bash
   docker compose -f infra/docker-compose.yml up -d
   ```
2. **Cài đặt Monorepo & Build WASM (tùy chọn khi có `wasm-pack`):**
   ```bash
   bun install
   bun run wasm:build
   ```
3. **Chạy 3 tầng phát triển:**
   - **AI Worker (Python):** `uvicorn app.main:app --app-dir services/ai-worker --port 8000 --reload`
   - **Orchestrator (BullMQ + DB):** `bun run dev:orchestrator`
   - **Gateway (Hono + SSE):** `bun run dev:gateway`
   - **Web Studio (Three.js + UI):** `bun run dev:web`
