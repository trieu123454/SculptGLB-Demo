import React, { useState } from 'react';
import { Bone, CheckCircle2, Layers } from 'lucide-react';
import type { HumanoidBoneName } from '@sculpt-glb/shared-types';
import type { RigController } from '../../engine3d/animation/RigController';
import { useStudioStore } from '../../shared/store/studioStore';
import { SectionCard } from '../../shared/ui/SectionCard';
import { SliderField } from '../../shared/ui/SliderField';

interface MeshInspectorPanelProps {
  rigControllerRef: React.MutableRefObject<RigController | null>;
}

export const MeshInspectorPanel: React.FC<MeshInspectorPanelProps> = ({
  rigControllerRef,
}) => {
  const { meshStats, detectedBones, showSkeleton, setShowSkeleton } = useStudioStore();
  const [selectedBone, setSelectedBone] = useState<HumanoidBoneName>('RightUpperArm');
  const [rotZ, setRotZ] = useState(0);

  const handleRotateBone = (val: number) => {
    setRotZ(val);
    rigControllerRef.current?.setBoneEulerOffset(selectedBone, 0, 0, val);
  };

  return (
    <div className="space-y-3">
      <SectionCard
        title="Thông Số Hình Học (Rust WASM Engine)"
        subtitle="Tính toán song song trên Web Worker"
      >
        <div className="grid grid-cols-2 gap-2 text-xs">
          <div className="rounded-xl bg-white border border-slate-200 p-2.5">
            <div className="text-[10.5px] text-slate-500">Số đỉnh (Vertices)</div>
            <div className="font-mono font-bold text-slate-900 mt-0.5">
              {meshStats.vertexCount.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-2.5">
            <div className="text-[10.5px] text-slate-500">Tam giác (Triangles)</div>
            <div className="font-mono font-bold text-slate-900 mt-0.5">
              {meshStats.triangleCount.toLocaleString('vi-VN')}
            </div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-2.5">
            <div className="text-[10.5px] text-slate-500">Kích thước In 3D (mm)</div>
            <div className="font-mono font-bold text-slate-900 mt-0.5">
              {meshStats.widthMM}×{meshStats.heightMM}×{meshStats.depthMM}
            </div>
          </div>
          <div className="rounded-xl bg-white border border-slate-200 p-2.5">
            <div className="text-[10.5px] text-slate-500">Diện tích bề mặt</div>
            <div className="font-mono font-bold text-emerald-700 mt-0.5">
              {meshStats.surfaceAreaMM2
                ? `${meshStats.surfaceAreaMM2.toLocaleString('vi-VN')} mm²`
                : 'Đang tính...'}
            </div>
          </div>
        </div>

        <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 flex items-center justify-between text-xs">
          <span className="font-semibold text-emerald-900 inline-flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-600" />
            Lưới Manifold Kín 360°
          </span>
          <span className="font-mono text-emerald-700 font-semibold">
            {meshStats.boneCount ?? detectedBones.length} Bones
          </span>
        </div>
      </SectionCard>

      <SectionCard
        title="Kiểm Tra Khung Xương (18 Khớp Humanoid)"
        rightSlot={
          <button
            type="button"
            onClick={() => setShowSkeleton(!showSkeleton)}
            className={`px-2 py-1 rounded-lg text-[10.5px] font-semibold cursor-pointer ${
              showSkeleton ? 'bg-slate-900 text-white' : 'bg-white border border-slate-200 text-slate-700'
            }`}
          >
            {showSkeleton ? 'Đang Hiện Xương' : 'Hiện Xương'}
          </button>
        }
      >
        {detectedBones.length === 0 ? (
          <div className="rounded-xl bg-white border border-slate-200 p-3 text-xs text-slate-500 flex items-center gap-2">
            <Layers className="w-4 h-4 text-slate-400 shrink-0" />
            <span>Hãy nhấn "Dựng & Gắn Xương Humanoid (18 Khớp)" để gắn Skeleton vào mô hình.</span>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex flex-wrap gap-1">
              {detectedBones.map((bone) => (
                <button
                  key={bone}
                  type="button"
                  onClick={() => {
                    setSelectedBone(bone);
                    setRotZ(0);
                  }}
                  className={`px-2 py-1 rounded-md text-[10px] font-mono cursor-pointer ${
                    selectedBone === bone
                      ? 'bg-emerald-600 text-white font-semibold'
                      : 'bg-white border border-slate-200 text-slate-700'
                  }`}
                >
                  <Bone className="w-2.5 h-2.5 inline mr-1" />
                  {bone}
                </button>
              ))}
            </div>

            <SliderField
              id="fk-bone-rot"
              label={`Thử xoay khớp ${selectedBone}`}
              value={rotZ}
              min={-1.5}
              max={1.5}
              step={0.05}
              displayValue={`${rotZ.toFixed(2)} rad`}
              onChange={handleRotateBone}
            />

            <button
              type="button"
              onClick={() => {
                rigControllerRef.current?.resetPose();
                setRotZ(0);
              }}
              className="w-full py-1.5 rounded-lg bg-white border border-slate-200 hover:border-slate-300 text-xs font-semibold text-slate-700 cursor-pointer"
            >
              Đặt Lại Tư Thế Chuẩn (T-Pose)
            </button>
          </div>
        )}
      </SectionCard>
    </div>
  );
};
