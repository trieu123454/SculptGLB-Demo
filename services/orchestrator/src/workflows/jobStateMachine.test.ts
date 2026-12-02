import test from 'node:test';
import assert from 'node:assert/strict';
import type { AssetRecord, JobProgressEvent, MotionClipDTO } from '@sculpt-glb/shared-types';
import { PostgresOrMemoryJobStore } from '../db/client.ts';
import {
  assertValidTransition,
  executeImageTo3DWorkflow,
  executeTextToMotionWorkflow,
  type AiWorkerInvoker,
  type ProgressPublisher,
} from './jobStateMachine.ts';

test('assertValidTransition enforces legal FSM paths and rejects invalid jumps', () => {
  assertValidTransition('queued', 'removing_bg');
  assertValidTransition('removing_bg', 'reconstructing_3d');
  assert.throws(() => assertValidTransition('queued', 'completed'));
  assert.throws(() => assertValidTransition('completed', 'failed'));
});

test('executeImageTo3DWorkflow & executeTextToMotionWorkflow drive full 3-tier state progression', async () => {
  const store = new PostgresOrMemoryJobStore();
  const events: JobProgressEvent[] = [];
  const publisher: ProgressPublisher = {
    async publish(_ch, ev) {
      events.push(ev);
    },
  };

  const mockAsset: AssetRecord = {
    id: 'asset-1',
    jobId: 'job-img-1',
    name: 'Orc Rigged',
    glbKey: 'outputs/orc-rigged.glb',
    downloadUrl: '/api/files/outputs/orc-rigged.glb',
    byteLength: 42000,
    rigged: true,
    boneCount: 18,
    animationNames: [],
    stats: {
      vertexCount: 1200,
      triangleCount: 2200,
      boneCount: 18,
      estimatedGlbKB: 42,
      widthMM: 84,
      heightMM: 168,
      depthMM: 42,
      subjectCoveragePercent: 35,
      printableWatertight: true,
    },
    createdAt: new Date().toISOString(),
  };

  const mockClip: MotionClipDTO = {
    id: 'clip-1',
    name: 'Walk & Wave',
    prompt: 'đi bộ rồi vẫy tay',
    durationSec: 2.5,
    fps: 30,
    loop: true,
    tracks: [],
  };

  const mockWorker: AiWorkerInvoker = {
    async runImageTo3D() {
      return { asset: mockAsset };
    },
    async runTextToMotion() {
      return { motionClip: mockClip, asset: { ...mockAsset, animationNames: ['Walk & Wave'] } };
    },
  };

  const outAsset = await executeImageTo3DWorkflow(
    'job-img-1',
    { name: 'Orc Rigged', storageKey: 'uploads/orc.png', autoRig: true },
    { store, publisher, worker: mockWorker }
  );
  assert.equal(outAsset.boneCount, 18);
  assert.deepEqual(
    events.map((e) => e.status),
    ['removing_bg', 'reconstructing_3d', 'auto_rigging', 'packaging_glb', 'completed']
  );

  events.length = 0;
  const motionRes = await executeTextToMotionWorkflow(
    'job-mot-1',
    { prompt: 'đi bộ rồi vẫy tay', glbKey: 'outputs/orc-rigged.glb' },
    { store, publisher, worker: mockWorker }
  );
  assert.equal(motionRes.motionClip.name, 'Walk & Wave');
  assert.deepEqual(
    events.map((e) => e.status),
    ['synthesizing_motion', 'packaging_glb', 'completed']
  );
});
