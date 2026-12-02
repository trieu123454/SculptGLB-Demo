export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number]; // [x, y, z, w]

// ============================================================================
// 18-Bone Canonical Humanoid Skeleton (Shared across Web, Orchestrator, Python AI Worker)
// ============================================================================

export type HumanoidBoneName =
  | 'Hips'
  | 'Spine'
  | 'Chest'
  | 'UpperChest'
  | 'Neck'
  | 'Head'
  | 'LeftUpperArm'
  | 'LeftLowerArm'
  | 'LeftHand'
  | 'RightUpperArm'
  | 'RightLowerArm'
  | 'RightHand'
  | 'LeftUpperLeg'
  | 'LeftLowerLeg'
  | 'LeftFoot'
  | 'RightUpperLeg'
  | 'RightLowerLeg'
  | 'RightFoot';

export const HUMANOID_18_BONES: readonly HumanoidBoneName[] = [
  'Hips',
  'Spine',
  'Chest',
  'UpperChest',
  'Neck',
  'Head',
  'LeftUpperArm',
  'LeftLowerArm',
  'LeftHand',
  'RightUpperArm',
  'RightLowerArm',
  'RightHand',
  'LeftUpperLeg',
  'LeftLowerLeg',
  'LeftFoot',
  'RightUpperLeg',
  'RightLowerLeg',
  'RightFoot',
] as const;

export const HUMANOID_18_PARENTS: Record<HumanoidBoneName, HumanoidBoneName | null> = {
  Hips: null,
  Spine: 'Hips',
  Chest: 'Spine',
  UpperChest: 'Chest',
  Neck: 'UpperChest',
  Head: 'Neck',
  LeftUpperArm: 'UpperChest',
  LeftLowerArm: 'LeftUpperArm',
  LeftHand: 'LeftLowerArm',
  RightUpperArm: 'UpperChest',
  RightLowerArm: 'RightUpperArm',
  RightHand: 'RightLowerArm',
  LeftUpperLeg: 'Hips',
  LeftLowerLeg: 'LeftUpperLeg',
  LeftFoot: 'LeftLowerLeg',
  RightUpperLeg: 'Hips',
  RightLowerLeg: 'RightUpperLeg',
  RightFoot: 'RightLowerLeg',
};

// ============================================================================
// Client Sculpting & Engine Architecture Types (Preserved from SculptGLB v1)
// ============================================================================

export type GeometryMode = 'subject_3d' | 'relief' | 'double_sided' | 'voxel' | 'cylindrical';
export type BaseShape = 'auto_crop' | 'rect' | 'disc';
export type MaterialPresetId =
  | 'sculpt_gray_clay'
  | 'textured_pbr'
  | 'royal_bronze'
  | 'brushed_titanium'
  | 'alabaster_marble';

export type ResolutionTier = 'standard' | 'ultra_2k' | 'ultra_4k';
export type EngineArchitectureId = 'trellis_2' | 'hunyuan3d_21' | 'pixal3d';
export type BackSculptStyle =
  | 'anatomical_hair_cloth'
  | 'flowing_cape_folds'
  | 'plated_back_armor';

export type CameraPresetView = 'front' | 'isometric' | 'left' | 'right' | 'back';
export type StudioFeatureTab =
  | 'image-to-3d'
  | 'motion-studio'
  | 'mesh-inspector'
  | 'asset-library';

export interface EngineArchitectureSpec {
  id: EngineArchitectureId;
  orderNumber: number;
  name: string;
  shortName: string;
  repoUrl: string;
  repoLabel: string;
  topStrength: string;
  exportFormatSpec: string;
  technicalPipeline: string;
  recommendedMaterial: MaterialPresetId;
}

export const ENGINE_ARCHITECTURE_SPECS: Record<EngineArchitectureId, EngineArchitectureSpec> = {
  trellis_2: {
    id: 'trellis_2',
    orderNumber: 1,
    name: 'Microsoft TRELLIS.2',
    shortName: 'TRELLIS.2',
    repoUrl: 'https://github.com/microsoft/TRELLIS.2',
    repoLabel: 'github.com/microsoft/TRELLIS.2',
    topStrength: 'Chi tiết hình học & vật liệu PBR tốt nhất',
    exportFormatSpec: '.glb (đầy đủ Albedo, Roughness, Metallic, Alpha)',
    technicalPipeline:
      'O-Voxel Structured 3D Latents · Dual-Grid Micro-Geometry + Full 4-Channel PBR Decomposition',
    recommendedMaterial: 'textured_pbr',
  },
  hunyuan3d_21: {
    id: 'hunyuan3d_21',
    orderNumber: 2,
    name: 'Tencent Hunyuan3D-2.1',
    shortName: 'Hunyuan3D-2.1',
    repoUrl: 'https://github.com/Tencent/Hunyuan3D-2.1',
    repoLabel: 'github.com/Tencent/Hunyuan3D-2.1',
    topStrength: 'Khối 3D sạch, chuẩn form nhất cho nhân vật/vật thể',
    exportFormatSpec: '.glb (tách riêng tạo khối và phủ vân PBR)',
    technicalPipeline:
      'Two-Stage Decoupled Pipeline: Hunyuan3D-DiT Clean Shape Manifold + Hunyuan3D-Paint PBR',
    recommendedMaterial: 'sculpt_gray_clay',
  },
  pixal3d: {
    id: 'pixal3d',
    orderNumber: 3,
    name: 'TencentARC Pixal3D',
    shortName: 'Pixal3D',
    repoUrl: 'https://github.com/TencentARC/Pixal3D',
    repoLabel: 'github.com/TencentARC/Pixal3D',
    topStrength: 'Giữ nguyên chi tiết & màu sắc gốc của ảnh 2D',
    exportFormatSpec: '.glb (chiếu ngược pixel trực tiếp lên lưới 3D)',
    technicalPipeline:
      'Direct Pixel-Aligned 2D-to-3D Back-Projection · 1:1 Orthographic UV & Vertex Projection',
    recommendedMaterial: 'textured_pbr',
  },
};

export interface ReconstructionParams {
  engineArchitecture: EngineArchitectureId;
  mode: GeometryMode;
  baseShape: BaseShape;
  resolution: number;
  resolutionTier: ResolutionTier;
  depthScale: number;
  detailSharpness: number;
  volumeInflation: number;
  autoCutoutSubject: boolean;
  cutoutSensitivity: number;
  edgeTrim: number;
  multiViewEnabled: boolean;
  backSculptStyle: BackSculptStyle;
  backHairDetail: number;
  backClothFolds: number;
  backSpineMuscleDepth: number;
  baseThickness: number;
  smoothingPasses: number;
  contrast: number;
  invertDepth: boolean;
  bgThreshold: number;
  bevelRim: boolean;
  materialPreset: MaterialPresetId;
  wireframeOverlay: boolean;
  autoRotate: boolean;
  explodedPreview: number;
  darkViewportBg: boolean;
}

export const DEFAULT_RECONSTRUCTION_PARAMS: ReconstructionParams = {
  engineArchitecture: 'hunyuan3d_21',
  mode: 'subject_3d',
  baseShape: 'auto_crop',
  resolution: 204,
  resolutionTier: 'ultra_2k',
  depthScale: 0.68,
  detailSharpness: 1.75,
  volumeInflation: 0.92,
  autoCutoutSubject: true,
  cutoutSensitivity: 0.56,
  edgeTrim: 1,
  multiViewEnabled: true,
  backSculptStyle: 'anatomical_hair_cloth',
  backHairDetail: 1.45,
  backClothFolds: 1.45,
  backSpineMuscleDepth: 1.35,
  baseThickness: 0.16,
  smoothingPasses: 2,
  contrast: 1.25,
  invertDepth: false,
  bgThreshold: 0.0,
  bevelRim: false,
  materialPreset: 'sculpt_gray_clay',
  wireframeOverlay: false,
  autoRotate: false,
  explodedPreview: 0,
  darkViewportBg: false,
};

export interface MeshStats {
  vertexCount: number;
  triangleCount: number;
  boneCount?: number;
  estimatedGlbKB: number;
  widthMM: number;
  heightMM: number;
  depthMM: number;
  surfaceAreaMM2?: number;
  subjectCoveragePercent: number;
  printableWatertight: boolean;
}

export interface GeneratedMeshData {
  positions: Float32Array;
  normals: Float32Array;
  uvs: Float32Array;
  colors: Float32Array;
  indices: Uint32Array;
  subjectMask: Uint8Array;
  depthField: Float32Array;
  stats: MeshStats;
}

export interface DorsalSculptFieldResult {
  dorsalDepth: Float32Array;
  dorsalMicroRelief: Float32Array;
}

export interface SamplePreset {
  id: string;
  name: string;
  category: string;
  description: string;
  imageUrl: string;
  defaultParams: Partial<ReconstructionParams>;
}

export interface ExportedGlbRecord {
  id: string;
  filename: string;
  byteLength: number;
  formattedSize: string;
  createdAt: string;
  blobUrl: string;
  vertexCount: number;
  triangleCount: number;
  modeLabel: string;
  validGlbHeader: boolean;
}

export const SAMPLE_PRESETS: SamplePreset[] = [
  {
    id: 'orc_warrior',
    name: 'Chiến Binh Orc Giáp Gai',
    category: 'Tượng 3D 360° · Rigged',
    description: 'Chiến binh Orc tách nền tự động, điêu khắc cơ bắp & giáp gai 360°.',
    imageUrl: '/samples/orc_sculpt_clean_1796197258919.jpg',
    defaultParams: {
      mode: 'subject_3d',
      baseShape: 'auto_crop',
      autoCutoutSubject: true,
      cutoutSensitivity: 0.45,
      edgeTrim: 1,
      resolution: 204,
      resolutionTier: 'ultra_2k',
      depthScale: 0.62,
      detailSharpness: 1.55,
      volumeInflation: 0.96,
      smoothingPasses: 3,
      contrast: 1.2,
      invertDepth: false,
      bgThreshold: 0.03,
      bevelRim: false,
      materialPreset: 'sculpt_gray_clay',
    },
  },
  {
    id: 'viking_warrior',
    name: 'Chiến Binh Bắc Âu Áo Choàng',
    category: 'Mũ Giáp & Áo Choàng 3D',
    description: 'Chiến binh Bắc Âu đội mũ sắt, áo choàng vải và khiên tròn 360°.',
    imageUrl: '/samples/viking_cape_warrior_1796197259965.jpg',
    defaultParams: {
      mode: 'subject_3d',
      baseShape: 'auto_crop',
      autoCutoutSubject: true,
      cutoutSensitivity: 0.45,
      edgeTrim: 1,
      resolution: 204,
      resolutionTier: 'ultra_2k',
      depthScale: 0.64,
      detailSharpness: 1.55,
      volumeInflation: 0.96,
      smoothingPasses: 3,
      contrast: 1.2,
      invertDepth: false,
      bgThreshold: 0.03,
      bevelRim: false,
      backSculptStyle: 'flowing_cape_folds',
      materialPreset: 'sculpt_gray_clay',
    },
  },
  {
    id: 'relief_medallion',
    name: 'Mặt Trời Hoàng Kim',
    category: 'Phù Điêu & Cổ Vật 3D',
    description: 'Tách nền sạch, giữ trọn vẹn chi tiết chạm nổi sắc nét.',
    imageUrl: '/samples/sample_relief_medallion_1796194282900.jpg',
    defaultParams: {
      mode: 'subject_3d',
      baseShape: 'auto_crop',
      autoCutoutSubject: true,
      cutoutSensitivity: 0.54,
      edgeTrim: 2,
      resolution: 192,
      resolutionTier: 'ultra_2k',
      depthScale: 0.56,
      detailSharpness: 1.55,
      volumeInflation: 0.78,
      smoothingPasses: 2,
      contrast: 1.25,
      invertDepth: false,
      bgThreshold: 0.08,
      bevelRim: false,
      materialPreset: 'textured_pbr',
    },
  },
  {
    id: 'alpine_terrain',
    name: 'Đỉnh Núi Tuyết Alps',
    category: 'Địa Hình Chi Tiết Cao',
    description: 'Mô hình địa hình 3D độ phân giải cao với từng rãnh núi.',
    imageUrl: '/samples/sample_alpine_terrain_1796194283770.jpg',
    defaultParams: {
      mode: 'relief',
      baseShape: 'rect',
      autoCutoutSubject: false,
      resolution: 184,
      resolutionTier: 'ultra_2k',
      depthScale: 0.78,
      detailSharpness: 1.65,
      volumeInflation: 0.6,
      baseThickness: 0.2,
      smoothingPasses: 1,
      contrast: 1.3,
      invertDepth: false,
      bgThreshold: 0.0,
      bevelRim: false,
      materialPreset: 'textured_pbr',
    },
  },
];

export const GEOMETRY_MODE_LABELS: Record<GeometryMode, string> = {
  subject_3d: 'Chủ Thể 3D Sạch Nền',
  double_sided: 'Tượng Điêu Khắc 360°',
  relief: 'Phù Điêu Khối 3D',
  voxel: 'Khối Voxel 3D',
  cylindrical: 'Trụ Xoay 360°',
};

export const MATERIAL_PRESET_LABELS: Record<
  MaterialPresetId,
  { name: string; swatch: string; metalness: number; roughness: number }
> = {
  sculpt_gray_clay: {
    name: 'Đất Sét Xám (3D Sculpt)',
    swatch: 'linear-gradient(135deg, #f1f5f9 0%, #64748b 100%)',
    metalness: 0.06,
    roughness: 0.56,
  },
  textured_pbr: {
    name: 'Màu Chủ Thể Gốc PBR',
    swatch: 'linear-gradient(135deg, #10b981 0%, #3b82f6 100%)',
    metalness: 0.06,
    roughness: 0.52,
  },
  royal_bronze: {
    name: 'Đồng Cổ Điêu Khắc',
    swatch: 'linear-gradient(135deg, #fbbf24 0%, #92400e 100%)',
    metalness: 0.85,
    roughness: 0.28,
  },
  brushed_titanium: {
    name: 'Titan Xước Công Nghiệp',
    swatch: 'linear-gradient(135deg, #e2e8f0 0%, #475569 100%)',
    metalness: 0.9,
    roughness: 0.24,
  },
  alabaster_marble: {
    name: 'Thạch Cao Trắng Mịn',
    swatch: 'linear-gradient(135deg, #ffffff 0%, #cbd5e1 100%)',
    metalness: 0.03,
    roughness: 0.36,
  },
};

// ============================================================================
// Enterprise 3-Tier Microservices Contracts (Web <-> Gateway <-> Orchestrator <-> AI Worker)
// ============================================================================

export const QUEUE_NAMES = {
  GENERATION: '3d-generation',
  MOTION: 'motion-synthesis',
} as const;

export const REDIS_CHANNELS = {
  JOB_PROGRESS: 'sculptglb:job-progress',
} as const;

export type JobType = 'image-to-3d' | 'text-to-motion';

export type JobStatus =
  | 'queued'
  | 'uploading'
  | 'removing_bg'
  | 'reconstructing_3d'
  | 'auto_rigging'
  | 'synthesizing_motion'
  | 'packaging_glb'
  | 'completed'
  | 'failed';

export interface UploadedFileRef {
  fileId: string;
  filename: string;
  storageKey: string;
  url: string;
  mimeType: string;
  byteLength: number;
  createdAt: string;
}

export interface MotionKeyframe {
  time: number;
  rotation: Quat;
  position?: Vec3;
}

export interface BoneMotionTrack {
  bone: HumanoidBoneName;
  keyframes: MotionKeyframe[];
}

export interface MotionClipDTO {
  id: string;
  name: string;
  prompt: string;
  durationSec: number;
  fps: number;
  loop: boolean;
  tracks: BoneMotionTrack[];
}

export interface AssetRecord {
  id: string;
  jobId: string;
  name: string;
  glbKey: string;
  downloadUrl: string;
  byteLength: number;
  rigged: boolean;
  boneCount: number;
  animationNames: string[];
  stats: MeshStats;
  createdAt: string;
}

export interface PipelineJob {
  id: string;
  type: JobType;
  status: JobStatus;
  progress: number;
  stageMessage: string;
  input: Record<string, unknown>;
  asset?: AssetRecord;
  motionClip?: MotionClipDTO;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface JobProgressEvent {
  jobId: string;
  type: JobType;
  status: JobStatus;
  progress: number;
  stageMessage: string;
  asset?: AssetRecord;
  motionClip?: MotionClipDTO;
  error?: string;
  timestamp: string;
}
