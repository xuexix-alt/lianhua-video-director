import type { Project, VideoTaskApiConfig } from '../types';
import type { ComfyVideoWorkflowPreset, VideoGenerationDraft } from '../videoGenerationTypes';
import type { FrozenVideoMotionReference, VideoMotionReference } from '../videoMotionTypes';
import { isVideoDirectorMotionVideo, videoMotionCapability } from '../videoMotionReferences';
import { mapManagedAssetDisplayUrl } from '../platform/assetUrl';

export function VideoMotionReferenceEditor({ project, draft, api, workflow, scope, disabled, frozenVideos, onChange }: {
  project: Project; draft: VideoGenerationDraft; api?: Omit<VideoTaskApiConfig, 'apiKey'>;
  workflow?: ComfyVideoWorkflowPreset; scope: string; disabled?: boolean;
  frozenVideos?: FrozenVideoMotionReference[]; onChange: (patch: Partial<VideoGenerationDraft>) => void;
}) {
  const capability = videoMotionCapability({ backend: draft.backend, api, workflow });
  const references = draft.videoReferences || [];
  if (!capability.supported && !references.length) return null;
  const assets = project.assets.filter(isVideoDirectorMotionVideo);
  const slots = [...new Set([...capability.slots.map((slot) => slot.slotIndex), ...references.map((reference) => reference.slotIndex)])].sort((a, b) => a - b);
  return <div className="vd-motion-references" role="group" aria-label={`${scope}动作视频参考`}>
    <p className="field-hint">动作视频提供运动、速度和接触过程；人物图片继续提供外貌。未选择时按当前剧情生成。</p>
    {slots.map((slotIndex) => {
      const slot = capability.slots.find((entry) => entry.slotIndex === slotIndex);
      const reference = references.find((entry) => entry.slotIndex === slotIndex);
      const asset = assets.find((entry) => entry.id === reference?.assetId);
      const frozen = draft.reuseTaskId && frozenVideos?.find((entry) => entry.assetId === reference?.assetId && entry.slotIndex === slotIndex);
      const media = frozen || asset;
      const url = mapManagedAssetDisplayUrl(media?.dataUrl || media?.url || (media?.relativePath ? `lianhua-asset://local/${media.relativePath.replace(/\\/gu, '/').split('/').map(encodeURIComponent).join('/')}` : ''));
      const patch = (next: NonNullable<VideoGenerationDraft['videoReferences']>) => onChange({ videoReferences: next, reuseTaskId: undefined });
      const changeUpload = (changes:Partial<VideoMotionReference>) =>
        patch(references.map(entry=>entry.slotIndex===slotIndex ? {...entry,...changes} : entry));
      const mode = reference?.uploadMode ?? 'smart';
      const clip = mode === 'smart' && reference?.clipSeconds !== undefined;
      const start = reference?.clipStart ?? 0;
      const seconds = reference?.clipSeconds ?? 0;
      return <div key={slotIndex} className="vd-motion-reference">
        <label className="field"><span>动作视频 {slotIndex + 1}</span><select aria-label={`${scope}动作视频 ${slotIndex + 1}`} value={reference?.assetId || ''} disabled={disabled}
          onChange={(event) => {
            const assetId = event.target.value;
            const next = references.filter((entry) => entry.slotIndex !== slotIndex);
            if (assetId && slot) next.push({ assetId, slotIndex, bindingId: slot.bindingId, notes: reference?.notes });
            patch(next.sort((a, b) => a.slotIndex - b.slotIndex));
          }}>
          <option value="">不使用动作视频</option>
          {reference && !asset && <option value={reference.assetId}>{frozen ? `${frozen.name} · 原任务参考` : '原参考视频'}</option>}
          {assets.map((entry) => <option key={entry.id} value={entry.id} disabled={!slot || Boolean(entry.missing)}>{entry.name}</option>)}
        </select></label>
        {!slot && reference && <p className="field-hint">当前连接没有对应视频输入，保留原选择供切回使用，本次不传入。</p>}
        {reference && <label className="field"><span>参考的动作与人物对应</span><input aria-label={`${scope}动作视频 ${slotIndex + 1} 用途`} value={reference.notes || ''} disabled={disabled}
          placeholder="例如：黑衣人物对应甲，白衣人物对应乙；参考交手速度与接触过程"
          onChange={(event) => patch(references.map((entry) => entry.slotIndex === slotIndex ? { ...entry, notes: event.target.value } : entry))} /></label>}
        {reference && slot && draft.backend==='comfyui' && typeof window !== 'undefined' && window.lianhuaDesktop?.prepareVideoUpload &&
          <div className="motion-upload">
            <label className="field"><span>参考视频上传{asset?.sizeBytes ? ' · '+(asset.sizeBytes/1048576).toFixed(1)+' MiB' : ''}{media?.durationSec ? ' · '+Number(media.durationSec.toFixed(2))+' 秒' : ''}</span>
              <select aria-label={scope+'视频上传方式 '+(slotIndex+1)} value={mode} disabled={disabled} onChange={e=>changeUpload({uploadMode:e.target.value as VideoMotionReference['uploadMode']})}>
                <option value="smart">智能处理 · 按镜头截取</option>
                <option value="full">完整视频 · 超过 90 MiB 压缩</option>
                <option value="original">原始画质 · 直接上传</option>
                <option value="cloud">云端已有素材 · 不上传</option>
              </select>
            </label>
            {mode==='smart' && <>
              <label className="check-row"><input type="checkbox" checked={clip} disabled={disabled}
                onChange={e=>changeUpload({clipStart:start,clipSeconds:e.target.checked ? Number(draft.parameters.duration)||project.storyboards.find(b=>b.id===draft.source?.storyboardId)?.durationSec||5 : undefined})}/>只上传指定片段</label>
              {clip && <div className="motion-times">
                <label>起点（秒）<input type="number" min="0" step="0.1" disabled={disabled} value={start} onChange={e=>changeUpload({clipStart:Math.max(0,+e.target.value)})}/></label>
                <label>时长（秒）<input type="number" min="0.01" step="0.1" disabled={disabled} value={seconds || ''} onChange={e=>changeUpload({clipSeconds:Math.max(0,+e.target.value)})}/></label>
              </div>}
            </>}
            {mode==='cloud' && <label className="field"><span>对应原片在 ComfyUI input 内的文件名</span>
              <input placeholder="例如 clips/shot01.mp4" value={reference.cloudFile||''} disabled={disabled} onChange={e=>changeUpload({cloudFile:e.target.value})}/></label>}
            {mode==='original' && (asset?.sizeBytes||0)>=100*1048576 && <strong role="status">超过 100 MiB，建议改用智能处理或云端已有素材。</strong>}
            <small className="field-hint">{mode==='cloud'?'请确认云端文件与所选原片一致。只检查文件是否存在。':
              mode==='original'?'保留文件原样。云端限制 100 MiB 时，过大的文件请改用智能处理。':
              (clip?'截取 '+start+'–'+Number((start+seconds).toFixed(2))+' 秒。':'保留完整时长。')+'上传目标不超过 90 MiB，本次启动内自动复用已上传文件。'}</small>
          </div>}
        {url && <video controls muted preload="none" src={url} aria-label={`${scope}动作视频 ${slotIndex + 1} 预览`} style={{ width: '100%', maxHeight: 180 }} />}
      </div>;
    })}
  </div>;
}
