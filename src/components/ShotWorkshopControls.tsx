import { useEffect, useRef, useState } from "react";
import { CircleAlert, Clock3, Cpu, SlidersHorizontal, X } from "lucide-react";
import { formatTimecode } from "../shotWorkshopModel";
import type { Shot, ShotDetectionSettings, ShotWorkshopJob } from "../shotWorkshopTypes";

export function ShotDuration({ label, durationUs }: { label: string; durationUs?: number }) {
  return <output className="sw-duration" aria-label={label}>
    {label}<strong className="sw-time">{durationUs === undefined ? "—" : formatTimecode(durationUs)}</strong>
  </output>;
}

const stages: Record<string, string> = {
  probe: "探测媒体", fingerprint: "校验原片指纹", detect: "分析镜头边界", thumbnails: "生成封面",
  proxy: "生成预览代理", render: "精确剪切", concat: "合并选片", verify: "验证成片", publish: "保存成片",
};
const jobNames = { import: "导入原片", detect: "自动拆镜", proxy: "预览代理", export: "导出新视频" };
const statuses = { queued: "等待中", running: "进行中", succeeded: "完成", failed: "失败", cancelled: "已取消", interrupted: "已中断" };

export function ShotTaskStatus({ job, cancelling, onCancel }: { job: ShotWorkshopJob; cancelling: boolean; onCancel: () => void }) {
  const active = job.status === "running" || job.status === "queued";
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  const currentProgress = job.progress && job.progress.total > 0 && Number.isFinite(job.progress.total) && Number.isFinite(job.progress.completed)
    ? job.progress : undefined;
  return (
    <div className="sw-task" data-status={job.status}>
      <div className="sw-task-label" role="status">
        {job.status === "failed" || job.status === "interrupted" ? <CircleAlert size={16} /> : <Cpu size={16} />}
        <strong>{jobNames[job.kind]}{active && stages[job.stage] ? ` · ${stages[job.stage]}` : ""}</strong>
        <span>{statuses[job.status]}</span>
      </div>
      {active && <progress aria-label={`任务进度：${stages[job.stage] ?? jobNames[job.kind]}`}
        value={currentProgress && currentProgress.completed} max={currentProgress?.total ?? 1} />}
      {active && currentProgress && <span className="sw-time">{Math.floor(Math.min(1, currentProgress.completed / currentProgress.total) * 100)}%</span>}
      <span className="sw-task-elapsed"><Clock3 size={13} />{formatTimecode(((job.finishedAt ?? now) - job.startedAt) * 1_000, 0)}</span>
      {job.kind === "export" && job.projectRevision !== undefined && <span className="sw-task-snapshot">
        快照 v{job.projectRevision}{job.selectedCount !== undefined ? ` · ${job.selectedCount} 个选片` : ""}
      </span>}
      {active && <button type="button" disabled={cancelling} onClick={onCancel}><X size={14} />{cancelling ? "正在取消" : "取消任务"}</button>}
      {job.error && <p role="alert" className="sw-task-error">{job.error}</p>}
    </div>
  );
}

const sensitivity = {
  adaptive: { normal: 3, sensitive: 2.2, conservative: 4 },
  content: { normal: 27, sensitive: 19, conservative: 36 },
};

export function ShotDetectionControls({ value, onChange, disabled, formRef, children }: {
  value: ShotDetectionSettings; onChange: (value: ShotDetectionSettings) => void; disabled: boolean;
  formRef: React.RefObject<HTMLFormElement>; children?: React.ReactNode;
}) {
  const thresholds = sensitivity[value.detector];
  const preset = Object.entries(thresholds).find(([, threshold]) => threshold === value.threshold)?.[0] ?? "custom";
  return (
    <details className="sw-settings">
      <summary><SlidersHorizontal size={15} />拆镜设置</summary>
      <form ref={formRef} onSubmit={event => event.preventDefault()}>
        <fieldset className="sw-field-grid" disabled={disabled}>
          <label>检测算法
            <select value={value.detector} onChange={event => {
              const detector = event.target.value as ShotDetectionSettings["detector"];
              onChange({ ...value, detector, threshold: sensitivity[detector].normal });
            }}>
              <option value="adaptive">自适应（推荐）</option><option value="content">固定阈值</option>
            </select>
          </label>
          <label>灵敏度
            <select value={preset} onChange={event => {
              const setting = event.target.value as keyof typeof thresholds;
              if (setting in thresholds) onChange({ ...value, threshold: thresholds[setting] });
            }}>
              <option value="normal">默认</option><option value="sensitive">较灵敏</option>
              <option value="conservative">较保守</option><option value="custom" disabled>自定义</option>
            </select>
          </label>
          <label>最短镜头（秒）
            <input type="number" min="0.1" max="60" step="0.001" required value={Number.isFinite(value.minShotUs) ? value.minShotUs / 1_000_000 : ""}
              onChange={event => onChange({ ...value, minShotUs: Math.round(event.target.valueAsNumber * 1_000_000) })} />
          </label>
          <label>检测阈值（越低越灵敏）
            <input type="number" min="0.1" max="100" step="0.01" required value={Number.isFinite(value.threshold) ? value.threshold : ""}
              onChange={event => onChange({ ...value, threshold: event.target.valueAsNumber })} />
          </label>
          {value.detector === "adaptive" && <label>最小画面变化
            <input type="number" min="0" max="100" step="0.01" required value={Number.isFinite(value.minContent) ? value.minContent : ""}
              onChange={event => onChange({ ...value, minContent: event.target.valueAsNumber })} />
          </label>}
          <label>分析降采样
            <select value={value.downscale} onChange={event => onChange({ ...value, downscale: event.target.value === "auto" ? "auto" : Number(event.target.value) })}>
              <option value="auto">自动</option>
              {Array.from({ length: 16 }, (_, index) => <option value={index + 1} key={index}>{index + 1}×</option>)}
            </select>
          </label>
        </fieldset>
        {children}
      </form>
    </details>
  );
}

export function ShotTimeline({ shots, checked, focused, durationUs, positionUs, onSeek }: {
  shots: Shot[]; checked: Set<string>; focused?: Shot; durationUs: number;
  positionUs: number; onSeek: (positionUs: number) => void;
}) {
  const track = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = track.current;
    if (!canvas || durationUs <= 0) return;
    const paint = () => {
      const context = canvas.getContext("2d");
      if (!context) return;
      const scale = window.devicePixelRatio || 1;
      canvas.width = Math.ceil(canvas.clientWidth * scale);
      canvas.height = Math.ceil(canvas.clientHeight * scale);
      if (!canvas.width || !canvas.height) return;
      context.clearRect(0, 0, canvas.width, canvas.height);
      const style = getComputedStyle(canvas);
      const theme = (token: string, fallback: string) => style.getPropertyValue(token).trim() || fallback;
      const normal = theme("--line-strong", "#d5cfde");
      const selected = theme("--violet", "#6f63cf");
      const current = theme("--pink", "#c84f86");
      for (const shot of shots) {
        const x = shot.startUs / durationUs * canvas.width;
        const end = shot.endUs / durationUs * canvas.width;
        context.fillStyle = shot.id === focused?.id ? current : checked.has(shot.id) ? selected : normal;
        context.fillRect(x, 0, Math.max(0.5, end - x - scale), canvas.height);
      }
    };
    const size = new ResizeObserver(paint);
    size.observe(canvas);
    const theme = new MutationObserver(paint);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["data-color-mode", "data-color-theme"] });
    paint();
    return () => { size.disconnect(); theme.disconnect(); };
  }, [checked, durationUs, focused?.id, shots]);
  return (
    <div className="sw-timeline">
      <div className="sw-control-row"><strong>原片时间轴</strong><span className="sw-time">{formatTimecode(durationUs)}</span></div>
      <div className="sw-timeline-bar">
        <canvas ref={track} aria-hidden="true" />
        <input type="range" aria-label="定位原片时间" min={0} max={Math.max(0, durationUs - 1)} step={1_000}
          value={positionUs} onChange={event => onSeek(event.target.valueAsNumber)} />
      </div>
    </div>
  );
}
