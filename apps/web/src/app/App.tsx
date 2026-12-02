import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';
import {
  Activity,
  Box,
  Check,
  CheckCircle2,
  Download,
  FolderArchive,
  Image as ImageIcon,
  RotateCw,
  X,
} from 'lucide-react';
import {
  ENGINE_ARCHITECTURE_SPECS,
  type StudioFeatureTab,
} from '@sculpt-glb/shared-types';
import { RigController } from '../engine3d/animation/RigController';
import { SceneManager } from '../engine3d/core/SceneManager';
import { triggerBrowserDownload } from '../engine3d/exporters/ModelExporter';
import { processImageFor3D } from '../engine3d/sculpt/textureAtlas';
import { AssetLibraryPanel } from '../features/asset-library/AssetLibraryPanel';
import { ExportStudioModal } from '../features/export-studio/ExportStudioModal';
import { ImageTo3DPanel } from '../features/image-to-3d/ImageTo3DPanel';
import { MeshInspectorPanel } from '../features/mesh-inspector/MeshInspectorPanel';
import { MotionStudioPanel } from '../features/motion-studio/MotionStudioPanel';
import { useStudioStore } from '../shared/store/studioStore';

const TABS: Array<{ id: StudioFeatureTab; label: string; icon: React.ReactNode }> = [
  { id: 'image-to-3d', label: 'Ảnh -> 3D', icon: <ImageIcon className="w-3.5 h-3.5" /> },
  { id: 'motion-studio', label: 'Motion AI', icon: <Activity className="w-3.5 h-3.5" /> },
  { id: 'mesh-inspector', label: 'Lưới & Xương', icon: <Box className="w-3.5 h-3.5" /> },
  { id: 'asset-library', label: 'Thư Viện', icon: <FolderArchive className="w-3.5 h-3.5" /> },
];

export const App: React.FC = () => {
  const {
    activeTab,
    setActiveTab,
    params,
    updateParams,
    activePreset,
    customImageUrl,
    customBackImageUrl,
    customFileName,
    imageBundle,
    setImageBundle,
    isProcessingLocal,
    setIsProcessingLocal,
    remoteGlbUrl,
    activeMotionClip,
    playback,
    updatePlayback,
    showSkeleton,
    meshStats,
    setMeshStats,
    setDetectedBones,
    cameraPreset,
    cameraPresetTrigger,
    selectCameraPreset,
    exportRecords,
    latestExportToast,
    setExportModalOpen,
    inspectorModalOpen,
    setInspectorModalOpen,
    errorBanner,
  } = useStudioStore();

  const exportGroupRef = useRef<THREE.Group | null>(null);
  const rigControllerRef = useRef<RigController | null>(null);
  const activeClipsRef = useRef<THREE.AnimationClip[]>([]);

  const currentImageSource = customImageUrl || activePreset.imageUrl;
  const activeTitle = customFileName || activePreset.name;
  const activeArchSpec = ENGINE_ARCHITECTURE_SPECS[params.engineArchitecture];

  // Live client-side 2D -> 3D Dual-Atlas sculpting
  useEffect(() => {
    let cancelled = false;
    setIsProcessingLocal(true);
    processImageFor3D(currentImageSource, params, customBackImageUrl)
      .then((bundle) => {
        if (!cancelled) {
          setImageBundle(bundle);
          setIsProcessingLocal(false);
        }
      })
      .catch(() => {
        if (!cancelled) setIsProcessingLocal(false);
      });
    return () => {
      cancelled = true;
    };
  }, [
    currentImageSource,
    customBackImageUrl,
    params.engineArchitecture,
    params.mode,
    params.autoCutoutSubject,
    params.cutoutSensitivity,
    params.edgeTrim,
    params.detailSharpness,
    params.volumeInflation,
    params.resolution,
    params.contrast,
    params.invertDepth,
    params.smoothingPasses,
    params.bgThreshold,
    params.baseShape,
    params.bevelRim,
    params.backSculptStyle,
    params.backHairDetail,
    params.backClothFolds,
    params.backSpineMuscleDepth,
    setImageBundle,
    setIsProcessingLocal,
  ]);

  return (
    <div className="relative w-screen h-screen overflow-hidden bg-white text-slate-900 select-none flex flex-col">
      {/* Studio Top Bar */}
      <header className="relative z-20 flex items-center justify-between gap-6 px-5 py-2.5 bg-white border-b border-slate-200 shrink-0">
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            selectCameraPreset('front');
          }}
          className="text-lg font-bold tracking-tight text-slate-900 font-display whitespace-nowrap"
        >
          SculptGLB <span className="text-xs font-mono text-emerald-700 font-semibold">Enterprise</span>
        </a>

        <nav className="hidden md:flex items-center gap-4 text-xs font-medium text-slate-600">
          <button
            type="button"
            onClick={() =>
              updateParams({
                materialPreset:
                  params.materialPreset === 'sculpt_gray_clay' ? 'textured_pbr' : 'sculpt_gray_clay',
              })
            }
            className="hover:text-slate-900 hover:underline underline-offset-4 cursor-pointer"
          >
            {params.materialPreset === 'sculpt_gray_clay'
              ? 'Chuyển Sang Màu Gốc PBR'
              : 'Chuyển Sang Đất Sét Xám'}
          </button>
          <button
            type="button"
            onClick={() => setInspectorModalOpen(true)}
            className="hover:text-slate-900 hover:underline underline-offset-4 cursor-pointer"
          >
            Kiểm Tra 4 Bản Đồ
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('asset-library')}
            className="hover:text-slate-900 hover:underline underline-offset-4 cursor-pointer"
          >
            Lịch Sử Xuất ({exportRecords.length})
          </button>
        </nav>

        <button
          type="button"
          onClick={() => setExportModalOpen(true)}
          className="px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-xl inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Download className="w-3.5 h-3.5 text-emerald-400" />
          <span>Xuất File .GLB</span>
        </button>
      </header>

      {/* Main Workspace */}
      <main className="relative flex-1 flex min-h-0 overflow-hidden">
        {/* Left Feature-Sliced Control Sidebar */}
        <aside className="w-[375px] shrink-0 h-full bg-white border-r border-slate-200 flex flex-col min-h-0">
          <div className="grid grid-cols-4 gap-1 p-2 border-b border-slate-200 bg-slate-50 shrink-0">
            {TABS.map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-2 px-1.5 rounded-xl text-[10.5px] font-semibold flex flex-col items-center gap-1 transition-colors cursor-pointer ${
                    active
                      ? 'bg-slate-900 text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {tab.icon}
                  <span className="truncate">{tab.label}</span>
                </button>
              );
            })}
          </div>

          <div className="flex-1 overflow-y-auto p-3.5">
            {activeTab === 'image-to-3d' && <ImageTo3DPanel />}
            {activeTab === 'motion-studio' && <MotionStudioPanel />}
            {activeTab === 'mesh-inspector' && (
              <MeshInspectorPanel rigControllerRef={rigControllerRef} />
            )}
            {activeTab === 'asset-library' && <AssetLibraryPanel />}
          </div>
        </aside>

        {/* Right Interactive 3D Viewport */}
        <div className="relative flex-1 h-full bg-[#f1f3f7] overflow-hidden">
          <SceneManager
            imageBundle={imageBundle}
            remoteGlbUrl={remoteGlbUrl}
            activeMotionClip={activeMotionClip}
            isPlaying={playback.isPlaying}
            playbackSpeed={playback.speed}
            loopPlayback={playback.loop}
            seekTimeSec={playback.seekTimeSec}
            showSkeleton={showSkeleton}
            params={params}
            cameraPreset={cameraPreset}
            cameraPresetTrigger={cameraPresetTrigger}
            onStatsUpdated={setMeshStats}
            onBonesDetected={setDetectedBones}
            onPlaybackTick={(t) => updatePlayback({ currentTime: t, seekTimeSec: null })}
            exportGroupRef={exportGroupRef}
            rigControllerRef={rigControllerRef}
            activeClipsRef={activeClipsRef}
          />

          {/* Top-Left Telemetry HUD */}
          <div className="pointer-events-none absolute top-4 left-5 z-10 max-w-3xl">
            <div className="inline-flex items-center gap-4 px-4 py-2 rounded-2xl bg-white border border-slate-200 shadow-sm">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono">
                <span className="font-sans text-xs font-semibold text-slate-900">Khả năng in</span>
                <span className="text-emerald-700 font-semibold">
                  {activeArchSpec.orderNumber}. {activeArchSpec.name}
                </span>
                <span className="text-slate-500">· Rust WASM + Three.js</span>
              </div>
              <span className="w-5 h-5 rounded-full bg-emerald-500 text-white flex items-center justify-center">
                <Check className="w-3.5 h-3.5 stroke-[3]" />
              </span>
            </div>

            <div
              data-testid="mesh-telemetry-bar"
              className={`flex flex-wrap items-center gap-2 text-xs mt-2 font-mono ${
                params.darkViewportBg ? 'text-slate-300' : 'text-slate-700'
              }`}
            >
              <span className="font-semibold">{activeTitle}</span>
              <span>·</span>
              <span>{meshStats.vertexCount.toLocaleString('vi-VN')} đỉnh</span>
              <span>·</span>
              <span>{meshStats.triangleCount.toLocaleString('vi-VN')} tam giác</span>
              <span>·</span>
              <span>
                {meshStats.widthMM}×{meshStats.heightMM}×{meshStats.depthMM} mm
              </span>
              {meshStats.boneCount ? (
                <>
                  <span>·</span>
                  <span className="text-emerald-700 font-semibold">{meshStats.boneCount} Bones</span>
                </>
              ) : null}
              {isProcessingLocal && <span className="text-emerald-600">· Đang dựng 3D...</span>}
            </div>
          </div>

          {/* Bottom-Right Quick Camera & Viewport Controls */}
          <div className="absolute bottom-4 right-5 z-10 flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl shadow-sm p-1.5">
            {([
              { id: 'front', label: 'Chính Diện' },
              { id: 'right', label: 'Nghiêng 90°' },
              { id: 'back', label: 'Mặt Sau' },
              { id: 'isometric', label: 'Phối Cảnh 3D' },
            ] as const).map((cam) => (
              <button
                key={cam.id}
                type="button"
                onClick={() => selectCameraPreset(cam.id)}
                className={`px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                  cameraPreset === cam.id
                    ? 'bg-slate-900 text-white font-semibold'
                    : 'text-slate-600 hover:bg-slate-100'
                }`}
              >
                {cam.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => updateParams({ autoRotate: !params.autoRotate })}
              className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                params.autoRotate ? 'bg-emerald-600 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              <RotateCw className="w-3.5 h-3.5" />
              <span>Xoay 360°</span>
            </button>
            <button
              type="button"
              onClick={() => updateParams({ darkViewportBg: !params.darkViewportBg })}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                params.darkViewportBg ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              {params.darkViewportBg ? 'Nền Sáng' : 'Nền Tối'}
            </button>
            <button
              type="button"
              onClick={() => updateParams({ wireframeOverlay: !params.wireframeOverlay })}
              className={`px-2.5 py-1.5 text-xs font-medium rounded-lg cursor-pointer ${
                params.wireframeOverlay ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
              }`}
            >
              Lưới Đỉnh
            </button>
          </div>

          {latestExportToast && (
            <div className="absolute top-4 right-5 z-20 flex items-center gap-3 px-4 py-2.5 rounded-2xl bg-white border border-emerald-300 shadow-lg text-xs">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <div>
                <div className="font-semibold">{latestExportToast.filename}</div>
                <div className="text-slate-500 font-mono">
                  {latestExportToast.formattedSize} · {latestExportToast.modeLabel}
                </div>
              </div>
              <button
                type="button"
                onClick={() =>
                  triggerBrowserDownload(latestExportToast.blobUrl, latestExportToast.filename)
                }
                className="px-2.5 py-1 bg-slate-900 text-white rounded-lg font-semibold cursor-pointer"
              >
                Tải Lại
              </button>
            </div>
          )}

          {errorBanner && (
            <div className="absolute top-20 left-5 z-20 px-4 py-2 rounded-xl bg-rose-50 border border-rose-300 text-xs text-rose-800 shadow-sm">
              {errorBanner}
            </div>
          )}
        </div>
      </main>

      <ExportStudioModal exportGroupRef={exportGroupRef} activeClipsRef={activeClipsRef} />

      {/* 4-Map Inspector Modal */}
      {inspectorModalOpen && imageBundle && (
        <div
          className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-4xl bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold">
                Kiểm Tra 4 Bản Đồ Tách Nền & Điêu Khắc — {activeTitle}
              </h2>
              <button
                type="button"
                onClick={() => setInspectorModalOpen(false)}
                className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              {[
                { label: '01. Ảnh Gốc', src: imageBundle.sourceDataUrl },
                { label: '02. Tách Chủ Thể', src: imageBundle.cutoutPreviewDataUrl },
                { label: '03. Depth Map', src: imageBundle.depthMapDataUrl },
                { label: '04. Normal Map', src: imageBundle.normalMapDataUrl },
              ].map((m) => (
                <div key={m.label} className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 space-y-1.5">
                  <div className="font-semibold text-slate-800">{m.label}</div>
                  <div className="aspect-square rounded-lg overflow-hidden bg-slate-900">
                    <img src={m.src} alt={m.label} className="w-full h-full object-contain" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
