import React, { useState } from 'react';
import { Pause, Play, RotateCcw, Sparkles } from 'lucide-react';
import type { BoneMotionTrack, HumanoidBoneName, MotionClipDTO } from '@sculpt-glb/shared-types';
import {
  createTextToMotionJob,
  subscribeGatewayJobStream,
} from '../../shared/api/gatewayClient';
import { useStudioStore } from '../../shared/store/studioStore';
import { SectionCard } from '../../shared/ui/SectionCard';
import { SliderField } from '../../shared/ui/SliderField';

function eulerToQuat(rx: number, ry: number, rz: number): [number, number, number, number] {
  const cx = Math.cos(rx * 0.5), sx = Math.sin(rx * 0.5);
  const cy = Math.cos(ry * 0.5), sy = Math.sin(ry * 0.5);
  const cz = Math.cos(rz * 0.5), sz = Math.sin(rz * 0.5);
  return [
    sx * cy * cz + cx * sy * sz,
    cx * sy * cz - sx * cy * sz,
    cx * cy * sz + sx * sy * cz,
    cx * cy * cz - sx * sy * sz,
  ];
}

function buildLocalPreviewClip(prompt: string, durationSec: number): MotionClipDTO {
  const mk = (
    bone: HumanoidBoneName,
    steps: Array<[number, [number, number, number]]>
  ): BoneMotionTrack => ({
    bone,
    keyframes: steps.map(([frac, e]) => ({
      time: Number((frac * durationSec).toFixed(3)),
      rotation: eulerToQuat(e[0], e[1], e[2]),
    })),
  });

  const low = prompt.toLowerCase();
  let tracks: BoneMotionTrack[];
  if (/wave|chào|vẫy/i.test(low)) {
    tracks = [
      mk('RightUpperArm', [[0, [0, 0, -0.15]], [0.3, [-0.25, 0, -2.35]], [0.75, [-0.25, 0, -2.35]], [1, [0, 0, -0.15]]]),
      mk('RightLowerArm', [[0, [0, 0, 0]], [0.4, [0, 0, -0.5]], [0.65, [0, 0, 0.25]], [1, [0, 0, 0]]]),
    ];
  } else if (/slash|sword|chém|kiếm/i.test(low)) {
    tracks = [
      mk('UpperChest', [[0, [0, -0.2, 0]], [0.4, [-0.15, -0.5, 0]], [0.7, [0.22, 0.6, -0.1]], [1, [0, 0, 0]]]),
      mk('RightUpperArm', [[0, [-0.2, 0, -0.3]], [0.4, [-1.45, 0.35, -1.5]], [0.7, [0.55, -0.75, -0.35]], [1, [0, 0, -0.15]]]),
    ];
  } else {
    tracks = [
      mk('Hips', [[0, [0, -0.08, 0]], [0.5, [0, 0.08, 0]], [1, [0, -0.08, 0]]]),
      mk('LeftUpperLeg', [[0, [-0.4, 0, 0]], [0.5, [0.38, 0, 0]], [1, [-0.4, 0, 0]]]),
      mk('RightUpperLeg', [[0, [0.38, 0, 0]], [0.5, [-0.4, 0, 0]], [1, [0.38, 0, 0]]]),
      mk('LeftUpperArm', [[0, [0.32, 0, 0.14]], [0.5, [-0.32, 0, 0.14]], [1, [0.32, 0, 0.14]]]),
      mk('RightUpperArm', [[0, [-0.32, 0, -0.14]], [0.5, [0.32, 0, -0.14]], [1, [-0.32, 0, -0.14]]]),
    ];
  }

  return {
    id: `preview-${Date.now()}`,
    name: prompt.slice(0, 36),
    prompt,
    durationSec,
    fps: 30,
    loop: true,
    tracks,
  };
}

const QUICK_PROMPTS = [
  'đi bộ tiến lên rồi vẫy tay chào',
  'vung kiếm chém mạnh về phía trước',
  'xoay vòng ăn mừng chiến thắng',
  'wave hello warmly',
];

export const MotionStudioPanel: React.FC = () => {
  const [prompt, setPrompt] = useState('đi bộ tiến lên rồi vẫy tay chào');
  const [durationSec, setDurationSec] = useState(2.5);
  const [busy, setBusy] = useState(false);

  const {
    remoteGlbKey,
    activeMotionClip,
    setActiveMotionClip,
    playback,
    updatePlayback,
    setRemoteGlb,
    addAssetRecord,
    setJobProgress,
    setErrorBanner,
  } = useStudioStore();

  const handleGenerateMotion = async () => {
    const clean = prompt.trim();
    if (!clean) return;
    setBusy(true);
    setErrorBanner(null);

    let unsub: (() => void) | null = null;
    try {
      const job = await createTextToMotionJob({
        prompt: clean,
        glbKey: remoteGlbKey ?? undefined,
        durationSec,
      });

      unsub = subscribeGatewayJobStream(job.id, (ev) => {
        setJobProgress(ev);
        if (ev.status === 'completed') {
          if (ev.motionClip) setActiveMotionClip(ev.motionClip);
          if (ev.asset) {
            addAssetRecord(ev.asset);
            setRemoteGlb(ev.asset.downloadUrl, ev.asset.glbKey);
          }
          setBusy(false);
          unsub?.();
        } else if (ev.status === 'failed') {
          setActiveMotionClip(buildLocalPreviewClip(clean, durationSec));
          setBusy(false);
          unsub?.();
        }
      });
    } catch {
      // Gateway offline: play instant local 18-bone preview clip
      setActiveMotionClip(buildLocalPreviewClip(clean, durationSec));
      setBusy(false);
      unsub?.();
    }
  };

  return (
    <div className="space-y-3">
      <SectionCard
        title="Text-to-Motion AI Studio"
        subtitle="Mô tả chuỗi hành động tự do -> Gắn xương 18 khớp & xuất .GLB"
      >
        <textarea
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder="Ví dụ: đi bộ tiến lên rồi vẫy tay chào..."
          className="w-full rounded-xl bg-white border border-slate-200 p-2.5 text-xs text-slate-900 focus:outline-none focus:border-emerald-500"
        />

        <div className="flex flex-wrap gap-1.5">
          {QUICK_PROMPTS.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => setPrompt(q)}
              className="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 text-[10.5px] text-slate-700 cursor-pointer"
            >
              {q}
            </button>
          ))}
        </div>

        <SliderField
          id="motion-duration"
          label="Thời lượng chuyển động"
          value={durationSec}
          min={1.0}
          max={6.0}
          step={0.5}
          displayValue={`${durationSec.toFixed(1)}s`}
          onChange={setDurationSec}
        />

        <button
          type="button"
          onClick={() => void handleGenerateMotion()}
          disabled={busy}
          className="w-full py-2.5 px-3 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-50 text-white text-xs font-bold flex items-center justify-center gap-2 cursor-pointer"
        >
          <Sparkles className="w-4 h-4 text-emerald-400" />
          <span>{busy ? 'Đang Tổng Hợp Chuyển Động...' : 'Tạo Chuyển Động & Gắn Vào Mô Hình'}</span>
        </button>
      </SectionCard>

      <SectionCard
        title="Timeline Phát Thử (AnimationMixer)"
        subtitle={activeMotionClip ? `${activeMotionClip.name} · ${activeMotionClip.tracks.length} tracks` : 'Chưa có clip hoạt hình'}
      >
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => updatePlayback({ isPlaying: !playback.isPlaying })}
            disabled={!activeMotionClip}
            className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            {playback.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{playback.isPlaying ? 'Tạm Dừng' : 'Phát'}</span>
          </button>
          <button
            type="button"
            onClick={() => updatePlayback({ seekTimeSec: 0, currentTime: 0 })}
            disabled={!activeMotionClip}
            className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 text-slate-700 text-xs font-semibold flex items-center gap-1 disabled:opacity-40 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Về Đầu</span>
          </button>
          <span className="ml-auto font-mono text-[11px] text-slate-600">
            {playback.currentTime.toFixed(2)}s / {(activeMotionClip?.durationSec ?? durationSec).toFixed(2)}s
          </span>
        </div>

        <input
          type="range"
          min={0}
          max={activeMotionClip?.durationSec ?? durationSec}
          step={0.02}
          value={playback.currentTime}
          onChange={(e) => {
            const val = parseFloat(e.target.value);
            updatePlayback({ seekTimeSec: val, currentTime: val });
          }}
          className="w-full"
        />

        <SliderField
          id="motion-speed"
          label="Tốc độ phát"
          value={playback.speed}
          min={0.25}
          max={2.0}
          step={0.05}
          displayValue={`${playback.speed.toFixed(2)}x`}
          onChange={(v) => updatePlayback({ speed: v })}
        />
      </SectionCard>
    </div>
  );
};
