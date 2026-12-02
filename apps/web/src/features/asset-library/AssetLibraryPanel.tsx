import React from 'react';
import { Box, Download, Play } from 'lucide-react';
import { triggerBrowserDownload } from '../../engine3d/exporters/ModelExporter';
import { useStudioStore } from '../../shared/store/studioStore';
import { SectionCard } from '../../shared/ui/SectionCard';

export const AssetLibraryPanel: React.FC = () => {
  const { assets, exportRecords, setRemoteGlb, setActiveTab } = useStudioStore();

  return (
    <div className="space-y-3">
      <SectionCard
        title={`Mô Hình Server (.GLB Rigged · ${assets.length})`}
        subtitle="Sinh bởi Tier 3B Python AI Worker"
      >
        {assets.length === 0 ? (
          <div className="rounded-xl bg-white border border-slate-200 p-4 text-center text-xs text-slate-500">
            Chưa có mô hình từ Server. Hãy chạy pipeline Image-to-3D hoặc Text-to-Motion để lưu tại đây.
          </div>
        ) : (
          <div className="space-y-2">
            {assets.map((a) => (
              <div key={a.id} className="rounded-xl bg-white border border-slate-200 p-2.5 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900 truncate inline-flex items-center gap-1.5">
                    <Box className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    {a.name}
                  </span>
                  <span className="font-mono text-[10px] text-emerald-700 bg-emerald-50 px-1.5 py-0.5 rounded">
                    {a.rigged ? `${a.boneCount} Bones` : 'Static'}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setRemoteGlb(a.downloadUrl, a.glbKey);
                      setActiveTab('motion-studio');
                    }}
                    className="flex-1 py-1 px-2 rounded-lg bg-slate-900 text-white text-[10.5px] font-semibold flex items-center justify-center gap-1 cursor-pointer"
                  >
                    <Play className="w-3 h-3" />
                    <span>Mở Trong Viewport</span>
                  </button>
                  <a
                    href={a.downloadUrl}
                    download={`${a.name}.glb`}
                    className="py-1 px-2.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-[10.5px] font-semibold inline-flex items-center gap-1"
                  >
                    <Download className="w-3 h-3" />
                    <span>.GLB</span>
                  </a>
                </div>
              </div>
            ))}
          </div>
        )}
      </SectionCard>

      <SectionCard
        title={`Lịch Sử Xuất File Client (.GLB · ${exportRecords.length})`}
        subtitle="Xuất trực tiếp từ trình duyệt WebGL"
      >
        {exportRecords.length === 0 ? (
          <div className="rounded-xl bg-white border border-slate-200 p-3 text-xs text-slate-500 text-center">
            Chưa có file `.glb` nào được tải xuống trong phiên này.
          </div>
        ) : (
          <div className="space-y-1.5">
            {exportRecords.map((rec) => (
              <div
                key={rec.id}
                className="rounded-xl bg-white border border-slate-200 p-2 flex items-center justify-between gap-2"
              >
                <div className="min-w-0">
                  <div className="text-[11px] font-mono font-semibold text-slate-900 truncate">
                    {rec.filename}
                  </div>
                  <div className="text-[10px] text-slate-500 font-mono">
                    {rec.formattedSize} · {rec.triangleCount.toLocaleString('vi-VN')} tris
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => triggerBrowserDownload(rec.blobUrl, rec.filename)}
                  className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-[10.5px] font-semibold cursor-pointer"
                >
                  Tải Lại
                </button>
              </div>
            ))}
          </div>
        )}
      </SectionCard>
    </div>
  );
};
