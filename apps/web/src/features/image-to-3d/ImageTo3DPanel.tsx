import React, { useRef } from 'react';
import {
  Crown,
  Eraser,
  ExternalLink,
  ImagePlus,
  Rocket,
  Trash2,
} from 'lucide-react';
import {
  ENGINE_ARCHITECTURE_SPECS,
  MATERIAL_PRESET_LABELS,
  SAMPLE_PRESETS,
  type BackSculptStyle,
  type EngineArchitectureId,
  type MaterialPresetId,
} from '@sculpt-glb/shared-types';
import {
  createImageTo3DJob,
  subscribeGatewayJobStream,
  uploadImageToGateway,
} from '../../shared/api/gatewayClient';
import { useStudioStore } from '../../shared/store/studioStore';
import { SectionCard } from '../../shared/ui/SectionCard';
import { SliderField } from '../../shared/ui/SliderField';
import { fileToDataUrl, urlToDataUrl } from '../../shared/utils/file';

const ARCH_ORDER: EngineArchitectureId[] = ['trellis_2', 'hunyuan3d_21', 'pixal3d'];
const BACK_STYLES: Array<{ id: BackSculptStyle; label: string }> = [
  { id: 'anatomical_hair_cloth', label: 'Tóc & Đai Áo' },
  { id: 'flowing_cape_folds', label: 'Áo Choàng Vải' },
  { id: 'plated_back_armor', label: 'Giáp Sống Lưng' },
];

export const ImageTo3DPanel: React.FC = () => {
  const {
    params,
    updateParams,
    activePreset,
    selectPreset,
    customImageUrl,
    customBackImageUrl,
    customFileName,
    setCustomFrontImage,
    setCustomBackImage,
    resetAll,
    imageBundle,
    cameraPreset,
    selectCameraPreset,
    jobProgress,
    setJobProgress,
    isSubmittingJob,
    setIsSubmittingJob,
    setRemoteGlb,
    addAssetRecord,
    setErrorBanner,
    setInspectorModalOpen,
  } = useStudioStore();

  const frontInputRef = useRef<HTMLInputElement | null>(null);
  const backInputRef = useRef<HTMLInputElement | null>(null);

  const activeArch = ENGINE_ARCHITECTURE_SPECS[params.engineArchitecture];
  const activeResTier =
    params.resolution >= 224 ? 'ultra4k' : params.resolution >= 196 ? 'ultra2k' : 'standard';

  const handleFrontUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    const url = await fileToDataUrl(file);
    setCustomFrontImage(url, file.name.replace(/\.[^/.]+$/, ''));
  };

  const handleBackUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !file.type.startsWith('image/')) return;
    const url = await fileToDataUrl(file);
    setCustomBackImage(url);
  };

  const handleDispatchEnterpriseJob = async () => {
    setIsSubmittingJob(true);
    setErrorBanner(null);
    let unsubscribe: (() => void) | null = null;

    try {
      const src = customImageUrl || activePreset.imageUrl;
      const base64DataUrl = src.startsWith('data:') ? src : await urlToDataUrl(src);
      const modelTitle = customFileName || activePreset.name;

      const uploaded = await uploadImageToGateway({
        filename: `${modelTitle}.png`,
        imageBase64: base64DataUrl,
      });

      const job = await createImageTo3DJob({
        name: modelTitle,
        storageKey: uploaded.storageKey,
        autoRig: true,
        params,
      });

      setJobProgress({
        jobId: job.id,
        type: job.type,
        status: job.status,
        progress: job.progress,
        stageMessage: job.stageMessage,
        timestamp: job.updatedAt,
      });

      unsubscribe = subscribeGatewayJobStream(job.id, (ev) => {
        setJobProgress(ev);
        if (ev.status === 'completed' && ev.asset) {
          addAssetRecord(ev.asset);
          setRemoteGlb(ev.asset.downloadUrl, ev.asset.glbKey);
          setIsSubmittingJob(false);
          unsubscribe?.();
        } else if (ev.status === 'failed') {
          setErrorBanner(ev.error || ev.stageMessage);
          setIsSubmittingJob(false);
          unsubscribe?.();
        }
      });
    } catch (err) {
      setErrorBanner(
        err instanceof Error
          ? `Không kết nối được Gateway (${err.message}). Chế độ Sculpt Client-side vẫn hoạt động bình thường.`
          : 'Không thể gửi job tới Gateway.'
      );
      setIsSubmittingJob(false);
      unsubscribe?.();
    }
  };

  return (
    <div className="space-y-3">
      <input
        ref={frontInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => void handleFrontUpload(e)}
        className="hidden"
      />
      <input
        ref={backInputRef}
        type="file"
        accept="image/png,image/jpeg,image/webp"
        onChange={(e) => void handleBackUpload(e)}
        className="hidden"
      />

      {/* 1. AI Engine Architecture Selector */}
      <SectionCard
        title={`Kiến trúc AI 3D (${activeArch.orderNumber}. ${activeArch.name})`}
        subtitle={activeArch.topStrength}
        rightSlot={
          <button
            type="button"
            onClick={() => setInspectorModalOpen(true)}
            className="px-2 py-1 text-[10.5px] font-semibold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg cursor-pointer"
          >
            4 Bản Đồ
          </button>
        }
      >
        <div className="grid grid-cols-3 gap-1.5">
          {ARCH_ORDER.map((id) => {
            const spec = ENGINE_ARCHITECTURE_SPECS[id];
            const active = params.engineArchitecture === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() =>
                  updateParams({
                    engineArchitecture: id,
                    materialPreset: spec.recommendedMaterial,
                  })
                }
                className={`px-2 py-1.5 rounded-xl border text-left transition-all cursor-pointer ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-200 hover:border-slate-300'
                }`}
              >
                <div className="text-[11px] font-bold truncate">
                  {spec.orderNumber}. {spec.shortName}
                </div>
                <div className={`text-[9.5px] truncate ${active ? 'text-emerald-300' : 'text-slate-500'}`}>
                  {id === 'trellis_2' ? 'PBR 4 kênh' : id === 'hunyuan3d_21' ? 'Khối 3D sạch' : 'Pixel 2D gốc'}
                </div>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl bg-white border border-slate-200 px-2.5 py-1.5 text-[10.5px] flex items-center justify-between gap-2">
          <span className="text-slate-500">Repo:</span>
          <a
            href={activeArch.repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="font-mono font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 truncate"
          >
            <span>{activeArch.repoLabel}</span>
            <ExternalLink className="w-3 h-3 shrink-0" />
          </a>
        </div>
      </SectionCard>

      {/* 2. Source Image & Quick Angle Slots */}
      <SectionCard title="Ảnh đầu vào & Chống 2 Mặt">
        <div className="relative h-36 w-full rounded-xl overflow-hidden bg-slate-900 border border-slate-200 group">
          {(imageBundle?.sourceDataUrl || customImageUrl || activePreset.imageUrl) && (
            <img
              src={imageBundle?.sourceDataUrl || customImageUrl || activePreset.imageUrl}
              alt="Ảnh chủ thể đầu vào"
              className="w-full h-full object-contain"
            />
          )}
          <div className="absolute inset-0 bg-slate-950/25 group-hover:bg-slate-950/40 transition-colors flex items-center justify-center">
            <button
              type="button"
              onClick={() => frontInputRef.current?.click()}
              className="px-3.5 py-1.5 rounded-xl bg-slate-900/80 hover:bg-slate-900 text-white text-xs font-semibold border border-white/20 cursor-pointer"
            >
              Tải ảnh lên
            </button>
          </div>
          <div className="absolute bottom-2 right-2 flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setInspectorModalOpen(true)}
              className="w-7 h-7 rounded-lg bg-slate-900/80 text-white flex items-center justify-center border border-white/15 cursor-pointer"
              title="Kiểm tra chủ thể tách nền"
            >
              <Eraser className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetAll}
              className="w-7 h-7 rounded-lg bg-slate-900/80 text-white flex items-center justify-center border border-white/15 cursor-pointer"
              title="Đặt lại mặc định"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {([
            { id: 'left', label: 'Góc Trái' },
            { id: 'back', label: 'Góc Sau' },
            { id: 'right', label: 'Góc Phải' },
          ] as const).map((slot) => (
            <button
              key={slot.id}
              type="button"
              onClick={() => selectCameraPreset(cameraPreset === slot.id ? 'front' : slot.id)}
              className={`py-1.5 px-2 rounded-lg border text-[11px] font-semibold cursor-pointer ${
                cameraPreset === slot.id
                  ? 'bg-emerald-50 border-emerald-500 text-emerald-800'
                  : 'bg-white border-slate-200 text-slate-600 hover:text-slate-900'
              }`}
            >
              {slot.label}
            </button>
          ))}
        </div>

        {/* Dedicated Back Sculpting Controls */}
        <div className="rounded-xl bg-white border border-emerald-200 p-2.5 space-y-2">
          <div className="text-[11px] font-bold text-slate-900">
            Điêu Khắc Mặt Sau (Tóc, Giáp & Quần Áo)
          </div>
          <div className="grid grid-cols-3 gap-1">
            {BACK_STYLES.map((st) => (
              <button
                key={st.id}
                type="button"
                onClick={() => {
                  updateParams({ backSculptStyle: st.id });
                  selectCameraPreset('back');
                }}
                className={`py-1 px-1.5 rounded-lg border text-[10px] font-semibold truncate cursor-pointer ${
                  params.backSculptStyle === st.id
                    ? 'bg-emerald-700 text-white border-emerald-700'
                    : 'bg-slate-50 text-slate-700 border-slate-200'
                }`}
              >
                {st.label}
              </button>
            ))}
          </div>

          <SliderField
            id="slider-back-hair"
            label="Chi tiết Tóc sau & Gáy"
            value={params.backHairDetail}
            min={0.2}
            max={2.2}
            step={0.05}
            displayValue={`${Math.round(params.backHairDetail * 100)}%`}
            onChange={(v) => updateParams({ backHairDetail: v })}
          />
          <SliderField
            id="slider-back-cloth"
            label="Nếp Vải Quần Áo & Đai Lưng"
            value={params.backClothFolds}
            min={0.2}
            max={2.2}
            step={0.05}
            displayValue={`${Math.round(params.backClothFolds * 100)}%`}
            onChange={(v) => updateParams({ backClothFolds: v })}
          />
          <SliderField
            id="slider-back-spine"
            label="Rãnh Cột Sống & Giáp Lưng"
            value={params.backSpineMuscleDepth}
            min={0.2}
            max={2.2}
            step={0.05}
            displayValue={`${Math.round(params.backSpineMuscleDepth * 100)}%`}
            onChange={(v) => updateParams({ backSpineMuscleDepth: v })}
          />

          <div className="flex items-center gap-1.5 pt-0.5">
            <button
              type="button"
              onClick={() => backInputRef.current?.click()}
              className="flex-1 py-1.5 px-2 rounded-lg bg-slate-100 hover:bg-emerald-50 border border-slate-200 text-[10.5px] font-semibold text-slate-800 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ImagePlus className="w-3.5 h-3.5 text-emerald-600" />
              <span>{customBackImageUrl ? 'Đổi Ảnh Mặt Sau' : 'Tải Ảnh Mặt Sau Riêng'}</span>
            </button>
            {customBackImageUrl && (
              <button
                type="button"
                onClick={() => setCustomBackImage(null)}
                className="px-2 py-1.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-[10.5px] font-semibold cursor-pointer"
              >
                Xóa
              </button>
            )}
          </div>
        </div>
      </SectionCard>

      {/* 3. Sample Presets */}
      <SectionCard title="Mẫu nhân vật & vật thể">
        <div className="grid grid-cols-2 gap-1.5">
          {SAMPLE_PRESETS.map((preset) => {
            const selected = activePreset.id === preset.id && !customFileName;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => selectPreset(preset)}
                className={`px-2 py-1.5 rounded-xl border text-left cursor-pointer ${
                  selected
                    ? 'bg-emerald-50 border-emerald-500 text-emerald-900'
                    : 'bg-white border-slate-200 text-slate-700'
                }`}
              >
                <div className="text-[11px] font-semibold truncate">{preset.name}</div>
                <div className="text-[9.5px] text-slate-500 truncate">{preset.category}</div>
              </button>
            );
          })}
        </div>
      </SectionCard>

      {/* 4. Resolution, Surface Material & Precision Sliders */}
      <SectionCard title="Độ phân giải, Vật liệu & Auto-Rig GPU">
        <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-slate-200/70">
          {([
            { tier: 'standard', label: 'Tiêu chuẩn', res: 164 },
            { tier: 'ultra2k', label: 'Ultra 2K', res: 204 },
            { tier: 'ultra4k', label: 'Ultra 4K', res: 232 },
          ] as const).map((item) => (
            <button
              key={item.tier}
              type="button"
              onClick={() => updateParams({ resolution: item.res })}
              className={`py-1.5 px-2 rounded-lg text-[11px] font-semibold flex items-center justify-center gap-1 cursor-pointer ${
                activeResTier === item.tier ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'
              }`}
            >
              <span>{item.label}</span>
              {item.tier !== 'standard' && <Crown className="w-3 h-3 text-amber-500" />}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          {(['sculpt_gray_clay', 'textured_pbr', 'royal_bronze', 'alabaster_marble'] as MaterialPresetId[]).map(
            (matId) => {
              const info = MATERIAL_PRESET_LABELS[matId];
              const active = params.materialPreset === matId;
              return (
                <button
                  key={matId}
                  type="button"
                  onClick={() => updateParams({ materialPreset: matId })}
                  className={`px-2 py-1.5 rounded-lg border text-left flex items-center gap-2 cursor-pointer ${
                    active
                      ? 'bg-slate-900 border-slate-900 text-white font-semibold'
                      : 'bg-white border-slate-200 text-slate-700'
                  }`}
                >
                  <span
                    className="w-3 h-3 rounded-full border border-slate-400/40 shrink-0"
                    style={{ background: info.swatch }}
                  />
                  <span className="text-[10.5px] truncate">{info.name}</span>
                </button>
              );
            }
          )}
        </div>

        <SliderField
          id="slider-sharpness"
          label="Độ sắc nét chi tiết (Cơ bắp & Giáp)"
          value={params.detailSharpness}
          min={0.4}
          max={2.4}
          step={0.05}
          displayValue={`${params.detailSharpness.toFixed(2)}x`}
          onChange={(v) => updateParams({ detailSharpness: v })}
        />
        <SliderField
          id="slider-volume"
          label="Độ phồng khối 3D (Volumetric Dome)"
          value={params.volumeInflation}
          min={0.2}
          max={1.5}
          step={0.05}
          displayValue={`${Math.round(params.volumeInflation * 100)}%`}
          onChange={(v) => updateParams({ volumeInflation: v })}
        />

        {/* Trigger Server 3-Tier Auto-Rigging 18 Bones Job */}
        <button
          type="button"
          onClick={() => void handleDispatchEnterpriseJob()}
          disabled={isSubmittingJob}
          className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white text-xs font-bold flex items-center justify-center gap-2 transition-colors cursor-pointer"
        >
          <Rocket className="w-4 h-4" />
          <span>
            {isSubmittingJob
              ? 'Đang Chạy Pipeline GPU & Auto-Rig 18 Khớp...'
              : 'Dựng & Gắn Xương Humanoid (18 Khớp · Server)'}
          </span>
        </button>

        {jobProgress && (
          <div className="rounded-xl bg-white border border-emerald-200 p-2 space-y-1">
            <div className="flex justify-between text-[10.5px] font-mono">
              <span className="font-semibold text-emerald-800">{jobProgress.status}</span>
              <span className="font-bold text-slate-800">{jobProgress.progress}%</span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-slate-200 overflow-hidden">
              <div
                className="h-full bg-emerald-500 transition-all"
                style={{ width: `${jobProgress.progress}%` }}
              />
            </div>
            <div className="text-[10px] text-slate-600">{jobProgress.stageMessage}</div>
          </div>
        )}
      </SectionCard>
    </div>
  );
};
