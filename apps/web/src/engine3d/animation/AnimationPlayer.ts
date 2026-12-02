import * as THREE from 'three';
import type { MotionClipDTO } from '@sculpt-glb/shared-types';

export function buildThreeAnimationClip(
  dto: MotionClipDTO,
  rootObject?: THREE.Object3D | null
): THREE.AnimationClip {
  const existingNames = new Set<string>();
  rootObject?.traverse((obj) => {
    if (obj.name) existingNames.add(obj.name);
  });

  const tracks: THREE.KeyframeTrack[] = [];

  for (const track of dto.tracks) {
    if (track.keyframes.length === 0) continue;

    let targetBoneName: string = track.bone;
    if (existingNames.size > 0 && !existingNames.has(targetBoneName)) {
      const lower = targetBoneName.toLowerCase();
      for (const candidate of existingNames) {
        const cLow = candidate.toLowerCase();
        if (cLow === lower || cLow === `mixamorig${lower}` || cLow.endsWith(lower)) {
          targetBoneName = candidate;
          break;
        }
      }
    }

    const times: number[] = [];
    const quats: number[] = [];
    for (const kf of track.keyframes) {
      times.push(kf.time);
      quats.push(kf.rotation[0], kf.rotation[1], kf.rotation[2], kf.rotation[3]);
    }
    tracks.push(new THREE.QuaternionKeyframeTrack(`${targetBoneName}.quaternion`, times, quats));
  }

  return new THREE.AnimationClip(dto.name, dto.durationSec, tracks);
}

export class AnimationPlayer {
  private mixer: THREE.AnimationMixer | null = null;
  private activeAction: THREE.AnimationAction | null = null;
  private isPlaying = false;
  private durationSec = 0;

  bindRoot(root: THREE.Object3D | null): void {
    this.dispose();
    if (!root) return;
    this.mixer = new THREE.AnimationMixer(root);
  }

  playClip(clip: THREE.AnimationClip, loop = true, speed = 1.0): void {
    if (!this.mixer) return;
    const nextAction = this.mixer.clipAction(clip);
    nextAction.setLoop(loop ? THREE.LoopRepeat : THREE.LoopOnce, loop ? Infinity : 1);
    nextAction.clampWhenFinished = !loop;
    nextAction.setEffectiveTimeScale(speed);
    nextAction.reset();

    if (this.activeAction && this.activeAction !== nextAction) {
      this.activeAction.crossFadeTo(nextAction, 0.25, false);
    }
    nextAction.play();
    this.activeAction = nextAction;
    this.durationSec = clip.duration;
    this.isPlaying = true;
  }

  setPaused(paused: boolean): void {
    this.isPlaying = !paused;
    if (this.activeAction) {
      this.activeAction.paused = paused;
    }
  }

  setSpeed(speed: number): void {
    if (this.activeAction) {
      this.activeAction.setEffectiveTimeScale(speed);
    }
  }

  seek(timeSec: number): void {
    if (!this.mixer || !this.activeAction) return;
    const clamped = Math.max(0, Math.min(this.durationSec || 1, timeSec));
    this.activeAction.time = clamped;
    this.mixer.update(0);
  }

  getCurrentTime(): number {
    if (!this.activeAction || this.durationSec <= 0) return 0;
    return this.activeAction.time % this.durationSec;
  }

  update(dt: number): number {
    if (this.mixer && this.activeAction && this.isPlaying) {
      this.mixer.update(dt);
    }
    return this.getCurrentTime();
  }

  dispose(): void {
    if (this.mixer) {
      this.mixer.stopAllAction();
      this.mixer = null;
    }
    this.activeAction = null;
    this.durationSec = 0;
    this.isPlaying = false;
  }
}
