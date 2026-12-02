import React, { useState } from 'react';
import { CheckCircle2, Download, FileBox, X } from 'lucide-react';
import * as THREE from 'three';
import { exportModelToGLB } from '../../engine3d/exporters/ModelExporter';
import { useStudioStore } from '../../shared/store/studioStore';

interface ExportStudioModalProps {
  exportGroupRef: React.MutableRefObject<THREE.Group | null>;
  activeClipsRef: React.MutableRefObject<THREE.AnimationClip[]>;
}

export const ExportStudioModal: React.FC<ExportStudioModalProps> = ({
  exportGroupRef,
  activeClipsRef,
}) => {
  const {
    exportModalOpen,
    setExportModalOpen,
    activePreset,
    customFileName,
    meshStats,
    addExportRecord,
    setErrorBanner,
  } = useStudioStore();

  const [includeAnimations, setIncludeAnimations] = useState(true);
  const [maxTexSize, setMaxTexSize] = useState(1024);
  const [exporting, setExporting] = useState(false);

  if (!exportModalOpen) return null;

  const handleExport = async () => {
    if (!exportGroupRef.current || exporting) return;
    setExporting(true);
    try {
      const rec = await exportModelToGLB({
        targetObject: exportGroupRef.current,
        animations: includeAnimations ? activeClipsRef.current : undefined,
        filenamePrefix: customFileName || activePreset.name,
        vertexCount: meshStats.vertexCount,
        triangleCount: meshStats.triangleCount,
        modeLabel:
          includeAnimations && activeClipsRef.current.length > 0
            ? `GLB Rigged + ${activeClipsRef.current.length} Animation`
            : 'GLB Sạch Nền 360°',
        maxTextureSize: maxTexSize,
      });
      addExportRecord(rec);
      setExportModalOpen(false);
    } catch {
      setErrorBanner('Không thể xuất file .GLB. Vui lòng thử lại.');
    } finally {
      setExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-center justify-center bg-slate-900/45 p-4"
      role="dialog"
      aria-modal="true"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-2xl shadow-2xl p-6 text-slate-900 space-y-4">
        <div className="flex items-center justify-between border-b border-slate-200 pb-3">
          <div className="flex items-center gap-2">
            <FileBox className="w-5 h-5 text-emerald-600" />
            <h2 className="text-base font-bold">Xuất File .GLB Chuẩn glTF 2.0</h2>
          </div>
          <button
            type="button"
            onClick={() => setExportModalOpen(false)}
            className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <label className="flex items-center justify-between p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer">
            <div>
              <div className="font-semibold text-slate-900">Đóng gói kèm Skeleton & Animation</div>
              <div className="text-[11px] text-slate-500">
                Hiện có {activeClipsRef.current.length} animation clip đang gắn
              </div>
            </div>
            <input
              type="checkbox"
              checked={includeAnimations}
              onChange={(e) => setIncludeAnimations(e.target.checked)}
              className="w-4 h-4 accent-emerald-600"
            />
          </label>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-1.5">
            <div className="font-semibold text-slate-900">Độ phân giải Texture tối đa</div>
            <div className="grid grid-cols-3 gap-1.5">
              {[512, 1024, 2048].map((sz) => (
                <button
                  key={sz}
                  type="button"
                  onClick={() => setMaxTexSize(sz)}
                  className={`py-1.5 rounded-lg border font-mono text-[11px] font-semibold cursor-pointer ${
                    maxTexSize === sz
                      ? 'bg-slate-900 text-white border-slate-900'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {sz}px
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-2 rounded-xl">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>
              {meshStats.vertexCount.toLocaleString('vi-VN')} đỉnh ·{' '}
              {meshStats.triangleCount.toLocaleString('vi-VN')} tam giác ·{' '}
              {meshStats.widthMM}×{meshStats.heightMM}×{meshStats.depthMM} mm
            </span>
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
          <button
            type="button"
            onClick={() => setExportModalOpen(false)}
            className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
          >
            Hủy
          </button>
          <button
            type="button"
            onClick={() => void handleExport()}
            disabled={exporting}
            className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>{exporting ? 'Đang Đóng Gói...' : 'Xuất & Tải File .GLB'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
