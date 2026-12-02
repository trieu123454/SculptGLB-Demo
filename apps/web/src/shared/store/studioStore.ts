import { create } from 'zustand';
import {
  DEFAULT_RECONSTRUCTION_PARAMS,
  SAMPLE_PRESETS,
  type AssetRecord,
  type CameraPresetView,
  type ExportedGlbRecord,
  type HumanoidBoneName,
  type JobProgressEvent,
  type MeshStats,
  type MotionClipDTO,
  type ReconstructionParams,
  type SamplePreset,
  type StudioFeatureTab,
} from '@sculpt-glb/shared-types';
import type { ProcessedImageBundle } from '../../engine3d/sculpt/textureAtlas';

interface PlaybackState {
  isPlaying: boolean;
  speed: number;
  loop: boolean;
  currentTime: number;
  seekTimeSec: number | null;
}

interface StudioState {
  activeTab: StudioFeatureTab;
  params: ReconstructionParams;
  activePreset: SamplePreset;
  customImageUrl: string | null;
  customBackImageUrl: string | null;
  customFileName: string | null;
  imageBundle: ProcessedImageBundle | null;
  isProcessingLocal: boolean;

  remoteGlbUrl: string | null;
  remoteGlbKey: string | null;
  jobProgress: JobProgressEvent | null;
  isSubmittingJob: boolean;

  meshStats: MeshStats;
  detectedBones: HumanoidBoneName[];
  showSkeleton: boolean;

  activeMotionClip: MotionClipDTO | null;
  playback: PlaybackState;

  cameraPreset: CameraPresetView;
  cameraPresetTrigger: number;

  assets: AssetRecord[];
  exportRecords: ExportedGlbRecord[];
  latestExportToast: ExportedGlbRecord | null;
  exportModalOpen: boolean;
  inspectorModalOpen: boolean;
  errorBanner: string | null;

  setActiveTab: (tab: StudioFeatureTab) => void;
  updateParams: (patch: Partial<ReconstructionParams>) => void;
  selectPreset: (preset: SamplePreset) => void;
  setCustomFrontImage: (url: string, name: string) => void;
  setCustomBackImage: (url: string | null) => void;
  resetAll: () => void;
  setImageBundle: (bundle: ProcessedImageBundle | null) => void;
  setIsProcessingLocal: (busy: boolean) => void;

  setRemoteGlb: (url: string | null, key?: string | null) => void;
  setJobProgress: (ev: JobProgressEvent | null) => void;
  setIsSubmittingJob: (busy: boolean) => void;

  setMeshStats: (stats: MeshStats) => void;
  setDetectedBones: (bones: HumanoidBoneName[]) => void;
  setShowSkeleton: (show: boolean) => void;

  setActiveMotionClip: (clip: MotionClipDTO | null) => void;
  updatePlayback: (patch: Partial<PlaybackState>) => void;
  selectCameraPreset: (preset: CameraPresetView) => void;

  addAssetRecord: (asset: AssetRecord) => void;
  addExportRecord: (rec: ExportedGlbRecord) => void;
  setExportModalOpen: (open: boolean) => void;
  setInspectorModalOpen: (open: boolean) => void;
  setErrorBanner: (msg: string | null) => void;
}

export const useStudioStore = create<StudioState>((set) => ({
  activeTab: 'image-to-3d',
  params: { ...DEFAULT_RECONSTRUCTION_PARAMS, ...SAMPLE_PRESETS[0].defaultParams },
  activePreset: SAMPLE_PRESETS[0],
  customImageUrl: null,
  customBackImageUrl: null,
  customFileName: null,
  imageBundle: null,
  isProcessingLocal: false,

  remoteGlbUrl: null,
  remoteGlbKey: null,
  jobProgress: null,
  isSubmittingJob: false,

  meshStats: {
    vertexCount: 46800,
    triangleCount: 93600,
    boneCount: 0,
    estimatedGlbKB: 1920,
    widthMM: 84,
    heightMM: 137,
    depthMM: 48,
    subjectCoveragePercent: 32,
    printableWatertight: true,
  },
  detectedBones: [],
  showSkeleton: true,

  activeMotionClip: null,
  playback: {
    isPlaying: true,
    speed: 1.0,
    loop: true,
    currentTime: 0,
    seekTimeSec: null,
  },

  cameraPreset: 'front',
  cameraPresetTrigger: 0,

  assets: [],
  exportRecords: [],
  latestExportToast: null,
  exportModalOpen: false,
  inspectorModalOpen: false,
  errorBanner: null,

  setActiveTab: (activeTab) => set({ activeTab }),
  updateParams: (patch) => set((s) => ({ params: { ...s.params, ...patch } })),
  selectPreset: (preset) =>
    set((s) => ({
      activePreset: preset,
      customImageUrl: null,
      customBackImageUrl: null,
      customFileName: null,
      remoteGlbUrl: null,
      params: { ...s.params, ...preset.defaultParams },
      cameraPreset: 'front',
      cameraPresetTrigger: s.cameraPresetTrigger + 1,
    })),
  setCustomFrontImage: (url, name) =>
    set((s) => ({
      customImageUrl: url,
      customFileName: name,
      remoteGlbUrl: null,
      params: {
        ...s.params,
        mode: 'subject_3d',
        baseShape: 'auto_crop',
        autoCutoutSubject: true,
        cutoutSensitivity: 0.52,
        edgeTrim: 1,
        resolution: 196,
        depthScale: 0.68,
        detailSharpness: 1.75,
        volumeInflation: 0.95,
      },
      cameraPreset: 'front',
      cameraPresetTrigger: s.cameraPresetTrigger + 1,
    })),
  setCustomBackImage: (customBackImageUrl) =>
    set((s) => ({
      customBackImageUrl,
      cameraPreset: customBackImageUrl ? 'back' : s.cameraPreset,
      cameraPresetTrigger: customBackImageUrl ? s.cameraPresetTrigger + 1 : s.cameraPresetTrigger,
    })),
  resetAll: () =>
    set((s) => ({
      customImageUrl: null,
      customBackImageUrl: null,
      customFileName: null,
      remoteGlbUrl: null,
      params: { ...DEFAULT_RECONSTRUCTION_PARAMS, ...s.activePreset.defaultParams },
      cameraPreset: 'front',
      cameraPresetTrigger: s.cameraPresetTrigger + 1,
    })),
  setImageBundle: (imageBundle) => set({ imageBundle }),
  setIsProcessingLocal: (isProcessingLocal) => set({ isProcessingLocal }),

  setRemoteGlb: (remoteGlbUrl, remoteGlbKey = null) => set({ remoteGlbUrl, remoteGlbKey }),
  setJobProgress: (jobProgress) => set({ jobProgress }),
  setIsSubmittingJob: (isSubmittingJob) => set({ isSubmittingJob }),

  setMeshStats: (meshStats) => set({ meshStats }),
  setDetectedBones: (detectedBones) => set({ detectedBones }),
  setShowSkeleton: (showSkeleton) => set({ showSkeleton }),

  setActiveMotionClip: (activeMotionClip) =>
    set((s) => ({
      activeMotionClip,
      playback: { ...s.playback, isPlaying: true, currentTime: 0, seekTimeSec: 0 },
    })),
  updatePlayback: (patch) => set((s) => ({ playback: { ...s.playback, ...patch } })),
  selectCameraPreset: (cameraPreset) =>
    set((s) => ({ cameraPreset, cameraPresetTrigger: s.cameraPresetTrigger + 1 })),

  addAssetRecord: (asset) =>
    set((s) => ({ assets: [asset, ...s.assets.filter((a) => a.id !== asset.id)] })),
  addExportRecord: (rec) =>
    set((s) => ({
      exportRecords: [rec, ...s.exportRecords],
      latestExportToast: rec,
    })),
  setExportModalOpen: (exportModalOpen) => set({ exportModalOpen }),
  setInspectorModalOpen: (inspectorModalOpen) => set({ inspectorModalOpen }),
  setErrorBanner: (errorBanner) => set({ errorBanner }),
}));
