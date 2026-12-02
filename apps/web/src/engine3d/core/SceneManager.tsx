import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import type {
  CameraPresetView,
  GeneratedMeshData,
  HumanoidBoneName,
  MeshStats,
  MotionClipDTO,
  ReconstructionParams,
} from '@sculpt-glb/shared-types';
import { AnimationPlayer, buildThreeAnimationClip } from '../animation/AnimationPlayer';
import { RigController } from '../animation/RigController';
import { disposeObject3D, loadGlbModel } from '../loaders/AssetLoader';
import { build3DMeshFromImage } from '../sculpt/meshBuilder';
import type { ProcessedImageBundle } from '../sculpt/textureAtlas';
import { wasmEngineBridge } from '../wasm-bridge';
import { applyCameraPresetTarget, createCameraRig, dampCameraRig } from './CameraRig';
import { setupStudioEnvironment } from './EnvironmentRig';

interface SceneManagerProps {
  imageBundle: ProcessedImageBundle | null;
  remoteGlbUrl: string | null;
  activeMotionClip: MotionClipDTO | null;
  isPlaying: boolean;
  playbackSpeed: number;
  loopPlayback: boolean;
  seekTimeSec: number | null;
  showSkeleton: boolean;
  params: ReconstructionParams;
  cameraPreset: CameraPresetView;
  cameraPresetTrigger: number;
  onStatsUpdated: (stats: MeshStats) => void;
  onBonesDetected: (bones: HumanoidBoneName[]) => void;
  onPlaybackTick: (timeSec: number) => void;
  exportGroupRef: React.MutableRefObject<THREE.Group | null>;
  rigControllerRef: React.MutableRefObject<RigController | null>;
  activeClipsRef: React.MutableRefObject<THREE.AnimationClip[]>;
}

export const SceneManager: React.FC<SceneManagerProps> = ({
  imageBundle,
  remoteGlbUrl,
  activeMotionClip,
  isPlaying,
  playbackSpeed,
  loopPlayback,
  seekTimeSec,
  showSkeleton,
  params,
  cameraPreset,
  cameraPresetTrigger,
  onStatsUpdated,
  onBonesDetected,
  onPlaybackTick,
  exportGroupRef,
  rigControllerRef,
  activeClipsRef,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const paramsRef = useRef(params);
  paramsRef.current = params;

  const isPlayingRef = useRef(isPlaying);
  isPlayingRef.current = isPlaying;

  const statsCbRef = useRef(onStatsUpdated);
  statsCbRef.current = onStatsUpdated;
  const bonesCbRef = useRef(onBonesDetected);
  bonesCbRef.current = onBonesDetected;
  const tickCbRef = useRef(onPlaybackTick);
  tickCbRef.current = onPlaybackTick;

  const apiRef = useRef<{
    rebuildSculptMesh: (bundle: ProcessedImageBundle, p: ReconstructionParams) => void;
    updateMaterialOnly: (p: ReconstructionParams) => void;
    loadRemoteGlb: (url: string) => Promise<void>;
    applyMotion: (clip: MotionClipDTO) => void;
    setCameraPreset: (preset: CameraPresetView) => void;
    setPlaybackPaused: (paused: boolean) => void;
    setPlaybackSpeed: (speed: number) => void;
    seekTime: (t: number) => void;
    setSkeletonVisible: (vis: boolean) => void;
    requestRender: () => void;
  } | null>(null);

  const lastGeoSigRef = useRef<string>('');
  const lastBundleRef = useRef<ProcessedImageBundle | null>(null);
  const lastGlbUrlRef = useRef<string | null>(null);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const isSoftwareGl = (() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      if (!gl) return true;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const gpu = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
    })();

    const width = container.clientWidth || window.innerWidth;
    const height = container.clientHeight || window.innerHeight;

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
    });
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 0.92;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const lightBg = new THREE.Color(0xf1f3f7);
    const darkBg = new THREE.Color(0x16181d);
    scene.background = paramsRef.current.darkViewportBg ? darkBg : lightBg;

    const { shadowTex } = setupStudioEnvironment(scene, renderer, isSoftwareGl);
    const camRig = createCameraRig(width, height, renderer.domElement, isSoftwareGl);
    const maxAniso = renderer.capabilities.getMaxAnisotropy();

    const rootGroup = new THREE.Group();
    scene.add(rootGroup);

    const exportGroup = new THREE.Group();
    exportGroup.name = 'SculptGLB_Enterprise_Subject';
    rootGroup.add(exportGroup);
    exportGroupRef.current = exportGroup;

    // Local Sculpt Mesh Setup
    const sculptGeo = new THREE.BufferGeometry();
    const sculptMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      roughness: 0.56,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const sculptMesh = new THREE.Mesh(sculptGeo, sculptMat);
    sculptMesh.name = 'Sculpted_3D_Subject_Mesh';
    sculptMesh.castShadow = !isSoftwareGl;
    sculptMesh.receiveShadow = !isSoftwareGl;
    exportGroup.add(sculptMesh);

    const wireMat = new THREE.MeshBasicMaterial({
      color: 0x2563eb,
      wireframe: true,
      transparent: true,
      opacity: 0.22,
    });
    const wireMesh = new THREE.Mesh(sculptGeo, wireMat);
    wireMesh.visible = false;
    rootGroup.add(wireMesh);

    let remoteScene: THREE.Group | null = null;
    const rigController = new RigController();
    rigControllerRef.current = rigController;
    const animPlayer = new AnimationPlayer();

    let activeColorTex: THREE.CanvasTexture | null = null;
    let activeClayTex: THREE.CanvasTexture | null = null;
    let activeNormalTex: THREE.CanvasTexture | null = null;
    let activeRoughTex: THREE.CanvasTexture | null = null;
    let activeMetalTex: THREE.CanvasTexture | null = null;

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let lastTime = performance.now();

    function requestRender() {
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        renderDirty = false;
        const dt = Math.min(0.1, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const p = paramsRef.current;
        let needsNext = dampCameraRig(camRig, dt);

        if (p.autoRotate && !isSoftwareGl) {
          rootGroup.rotation.y += dt * 0.55;
          needsNext = true;
        }

        if (remoteScene && activeClipsRef.current.length > 0 && isPlayingRef.current) {
          const curT = animPlayer.update(dt);
          tickCbRef.current(curT);
          needsNext = true;
        }

        camRig.controls.update();
        renderer.render(scene, camRig.camera);
        renderBusy = false;
        if (renderDirty || needsNext) {
          requestRender();
        }
      });
    }

    camRig.controls.addEventListener('start', () => {
      camRig.transitionActive = false;
    });
    camRig.controls.addEventListener('change', () => requestRender());

    const updateMaterialOnly = (p: ReconstructionParams) => {
      scene.background = p.darkViewportBg ? darkBg : lightBg;
      wireMesh.visible = !remoteScene && p.wireframeOverlay;
      if (remoteScene) {
        remoteScene.traverse((obj) => {
          const mesh = obj as THREE.Mesh;
          if (mesh.isMesh && mesh.material) {
            const mat = mesh.material as THREE.MeshStandardMaterial;
            mat.wireframe = p.wireframeOverlay;
          }
        });
      }

      sculptMat.transmission = 0;
      sculptMat.transparent = false;
      sculptMat.opacity = 1;
      sculptMat.clearcoat = 0;
      sculptMat.anisotropy = 0;
      sculptMat.vertexColors = false;
      sculptMat.metalnessMap = null;

      const normStrength = 0.55 + p.detailSharpness * 0.25;
      if (p.materialPreset === 'sculpt_gray_clay') {
        sculptMat.color.setHex(0xd6d9e0);
        sculptMat.map = activeClayTex;
        sculptMat.normalMap = activeNormalTex;
        sculptMat.normalScale.set(0.26, 0.26);
        sculptMat.roughnessMap = activeRoughTex;
        sculptMat.roughness = 0.78;
        sculptMat.metalness = 0.02;
        sculptMat.envMapIntensity = 0.28;
      } else if (p.materialPreset === 'textured_pbr') {
        sculptMat.color.setHex(0xffffff);
        sculptMat.map = p.mode === 'voxel' ? null : activeColorTex;
        sculptMat.vertexColors = p.mode === 'voxel';
        sculptMat.normalMap = activeNormalTex;
        sculptMat.normalScale.set(normStrength * 0.45, normStrength * 0.45);
        sculptMat.roughnessMap = activeRoughTex;
        sculptMat.metalnessMap = activeMetalTex;
        sculptMat.roughness = p.engineArchitecture === 'trellis_2' ? 0.68 : 0.56;
        sculptMat.metalness = p.engineArchitecture === 'trellis_2' ? 0.42 : 0.24;
        sculptMat.clearcoat = 0.08;
        sculptMat.envMapIntensity = 0.85;
      } else if (p.materialPreset === 'royal_bronze') {
        sculptMat.color.setHex(0xd99b26);
        sculptMat.map = activeClayTex;
        sculptMat.normalMap = activeNormalTex;
        sculptMat.normalScale.set(0.35, 0.35);
        sculptMat.roughnessMap = activeRoughTex;
        sculptMat.roughness = 0.28;
        sculptMat.metalness = 0.85;
        sculptMat.clearcoat = 0.25;
        sculptMat.envMapIntensity = 1.0;
      } else if (p.materialPreset === 'brushed_titanium') {
        sculptMat.color.setHex(0xcbd5e1);
        sculptMat.map = activeClayTex;
        sculptMat.normalMap = activeNormalTex;
        sculptMat.normalScale.set(0.32, 0.32);
        sculptMat.roughnessMap = activeRoughTex;
        sculptMat.roughness = 0.24;
        sculptMat.metalness = 0.88;
        sculptMat.envMapIntensity = 1.0;
      } else {
        sculptMat.color.setHex(0xf8fafc);
        sculptMat.map = activeClayTex;
        sculptMat.normalMap = activeNormalTex;
        sculptMat.normalScale.set(0.28, 0.28);
        sculptMat.roughnessMap = null;
        sculptMat.roughness = 0.42;
        sculptMat.metalness = 0.02;
        sculptMat.envMapIntensity = 0.65;
      }
      sculptMat.needsUpdate = true;
      requestRender();
    };

    const rebuildSculptMesh = (bundle: ProcessedImageBundle, p: ReconstructionParams) => {
      if (remoteScene) {
        exportGroup.remove(remoteScene);
        disposeObject3D(remoteScene);
        remoteScene = null;
      }
      sculptMesh.visible = true;

      const meshData: GeneratedMeshData = build3DMeshFromImage(
        bundle.rgbaBuffer,
        bundle.gridWidth,
        bundle.gridHeight,
        p
      );

      sculptGeo.setAttribute('position', new THREE.BufferAttribute(meshData.positions, 3));
      sculptGeo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
      sculptGeo.setAttribute('uv', new THREE.BufferAttribute(meshData.uvs, 2));
      sculptGeo.setAttribute('color', new THREE.BufferAttribute(meshData.colors, 3));
      sculptGeo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));
      sculptGeo.computeTangents();
      sculptGeo.computeBoundingBox();
      sculptGeo.computeBoundingSphere();

      activeColorTex?.dispose();
      activeClayTex?.dispose();
      activeNormalTex?.dispose();
      activeRoughTex?.dispose();
      activeMetalTex?.dispose();

      activeColorTex = new THREE.CanvasTexture(bundle.colorCanvas);
      activeColorTex.colorSpace = THREE.SRGBColorSpace;
      activeColorTex.anisotropy = maxAniso;

      activeClayTex = new THREE.CanvasTexture(bundle.clayCavityCanvas);
      activeClayTex.colorSpace = THREE.SRGBColorSpace;
      activeClayTex.anisotropy = maxAniso;

      activeNormalTex = new THREE.CanvasTexture(bundle.normalCanvas);
      activeNormalTex.colorSpace = THREE.NoColorSpace;
      activeNormalTex.anisotropy = maxAniso;

      activeRoughTex = new THREE.CanvasTexture(bundle.roughnessCanvas);
      activeRoughTex.colorSpace = THREE.NoColorSpace;
      activeRoughTex.anisotropy = maxAniso;

      activeMetalTex = new THREE.CanvasTexture(bundle.metalnessCanvas);
      activeMetalTex.colorSpace = THREE.NoColorSpace;
      activeMetalTex.anisotropy = maxAniso;

      updateMaterialOnly(p);
      statsCbRef.current(meshData.stats);
      bonesCbRef.current([]);

      // Offload exact BoundingBox mm & Surface Area mm^2 to WASM / Web Worker
      void wasmEngineBridge
        .computeMeshMetrics(meshData.positions, meshData.indices, 42)
        .then((metrics) => {
          statsCbRef.current({
            ...meshData.stats,
            surfaceAreaMM2: metrics.surfaceAreaMM2,
          });
        });
    };

    const loadRemoteGlb = async (url: string) => {
      const { scene: loadedScene, animations } = await loadGlbModel(url);
      if (remoteScene) {
        exportGroup.remove(remoteScene);
        disposeObject3D(remoteScene);
      }
      sculptMesh.visible = false;
      wireMesh.visible = false;

      // Center and normalize loaded model into viewport frame
      const box = new THREE.Box3().setFromObject(loadedScene);
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      const maxDim = Math.max(size.x, size.y, size.z, 0.001);
      const scale = 3.15 / maxDim;
      loadedScene.scale.setScalar(scale);
      loadedScene.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

      remoteScene = loadedScene;
      exportGroup.add(loadedScene);

      const bones = rigController.bind(loadedScene);
      rigController.setHelperVisible(showSkeleton);
      bonesCbRef.current(bones);

      animPlayer.bindRoot(loadedScene);
      activeClipsRef.current = animations;
      if (animations.length > 0) {
        animPlayer.playClip(animations[0], loopPlayback, playbackSpeed);
      }

      let totalVerts = 0;
      let totalTris = 0;
      loadedScene.traverse((obj) => {
        const m = obj as THREE.Mesh;
        if (m.isMesh && m.geometry) {
          totalVerts += m.geometry.getAttribute('position')?.count ?? 0;
          totalTris += m.geometry.index
            ? Math.floor(m.geometry.index.count / 3)
            : Math.floor((m.geometry.getAttribute('position')?.count ?? 0) / 3);
        }
      });

      statsCbRef.current({
        vertexCount: totalVerts,
        triangleCount: totalTris,
        boneCount: bones.length,
        estimatedGlbKB: Math.max(16, Math.round((totalVerts * 48 + totalTris * 12) / 1024)),
        widthMM: Math.round(size.x * scale * 42),
        heightMM: Math.round(size.y * scale * 42),
        depthMM: Math.round(size.z * scale * 42),
        subjectCoveragePercent: 100,
        printableWatertight: true,
      });

      requestRender();
    };

    const applyMotion = (clipDto: MotionClipDTO) => {
      const targetRoot = remoteScene ?? exportGroup;
      animPlayer.bindRoot(targetRoot);
      const threeClip = buildThreeAnimationClip(clipDto, targetRoot);
      activeClipsRef.current = [threeClip];
      animPlayer.playClip(threeClip, loopPlayback, playbackSpeed);
      requestRender();
    };

    apiRef.current = {
      rebuildSculptMesh,
      updateMaterialOnly,
      loadRemoteGlb,
      applyMotion,
      setCameraPreset: (preset) => {
        applyCameraPresetTarget(camRig, preset, isSoftwareGl);
        requestRender();
      },
      setPlaybackPaused: (paused) => {
        animPlayer.setPaused(paused);
        requestRender();
      },
      setPlaybackSpeed: (speed) => {
        animPlayer.setSpeed(speed);
      },
      seekTime: (t) => {
        animPlayer.seek(t);
        requestRender();
      },
      setSkeletonVisible: (vis) => {
        rigController.setHelperVisible(vis);
        requestRender();
      },
      requestRender,
    };

    const onResize = () => {
      if (!container) return;
      const w = container.clientWidth || window.innerWidth;
      const h = container.clientHeight || window.innerHeight;
      camRig.camera.aspect = w / Math.max(1, h);
      camRig.camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };

    window.addEventListener('resize', onResize);
    requestRender();

    return () => {
      window.removeEventListener('resize', onResize);
      cancelAnimationFrame(frameId);
      animPlayer.dispose();
      rigController.clearHelper();
      activeColorTex?.dispose();
      activeClayTex?.dispose();
      activeNormalTex?.dispose();
      activeRoughTex?.dispose();
      activeMetalTex?.dispose();
      shadowTex.dispose();
      disposeObject3D(remoteScene);
      sculptGeo.dispose();
      sculptMat.dispose();
      renderer.dispose();
    };
  }, [exportGroupRef, rigControllerRef, activeClipsRef]);

  useEffect(() => {
    if (!apiRef.current) return;
    if (remoteGlbUrl && remoteGlbUrl !== lastGlbUrlRef.current) {
      lastGlbUrlRef.current = remoteGlbUrl;
      void apiRef.current.loadRemoteGlb(remoteGlbUrl);
      return;
    }
    if (!remoteGlbUrl && imageBundle) {
      const geoSig = [
        imageBundle.sourceDataUrl.length,
        imageBundle.gridWidth,
        imageBundle.gridHeight,
        params.engineArchitecture,
        params.mode,
        params.autoCutoutSubject,
        params.cutoutSensitivity,
        params.edgeTrim,
        params.backSculptStyle,
        params.backHairDetail,
        params.backClothFolds,
        params.backSpineMuscleDepth,
        params.detailSharpness,
        params.volumeInflation,
        params.resolution,
      ].join('|');

      if (geoSig !== lastGeoSigRef.current || imageBundle !== lastBundleRef.current) {
        lastGeoSigRef.current = geoSig;
        lastBundleRef.current = imageBundle;
        apiRef.current.rebuildSculptMesh(imageBundle, params);
      } else {
        apiRef.current.updateMaterialOnly(params);
      }
    }
  }, [imageBundle, remoteGlbUrl, params]);

  useEffect(() => {
    if (!apiRef.current || !activeMotionClip) return;
    apiRef.current.applyMotion(activeMotionClip);
  }, [activeMotionClip]);

  useEffect(() => {
    apiRef.current?.setPlaybackPaused(!isPlaying);
  }, [isPlaying]);

  useEffect(() => {
    apiRef.current?.setPlaybackSpeed(playbackSpeed);
  }, [playbackSpeed]);

  useEffect(() => {
    if (seekTimeSec !== null) {
      apiRef.current?.seekTime(seekTimeSec);
    }
  }, [seekTimeSec]);

  useEffect(() => {
    apiRef.current?.setSkeletonVisible(showSkeleton);
  }, [showSkeleton]);

  useEffect(() => {
    if (cameraPresetTrigger > 0) {
      apiRef.current?.setCameraPreset(cameraPreset);
    }
  }, [cameraPreset, cameraPresetTrigger]);

  return (
    <div
      ref={mountRef}
      data-testid="viewport-3d-canvas"
      className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing"
      aria-label="Không gian xem mô hình 3D tương tác"
    />
  );
};
