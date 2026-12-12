import {castBindings} from './directorReferences';
import type { AppSettings, Project } from './types';
import { emptyVideoDraft } from './videoDirectorDraft';
import { videoConfiguredApiState } from './videoGenerationSource';
import { resolveComfyVideoWorkflow } from './videoWorkflowSelection';
import { videoMotionCapability } from './videoMotionReferences';
import type { RemixPlan, RemixShot } from './videoRemixModel';
import type { VideoGenerationDraft } from './videoGenerationTypes';

export function remixTarget(settings: AppSettings) {
  const draft = emptyVideoDraft(settings);
  const workflow = draft.backend === 'comfyui' ? resolveComfyVideoWorkflow(settings.comfyuiVideo, draft.workflowId) : undefined;
  const api = videoConfiguredApiState(settings, draft).api;
  const slot = videoMotionCapability({backend:draft.backend, workflow, api}).slots[0];
  return { draft, slot, workflow, label: workflow?.name || api?.model || '当前连接' };
}
export function timeline(shots: RemixShot[]) {
  let end = 0;
  return shots.map(shot => {
    const start = end;
    end = Number((start + shot.seconds).toFixed(2));
    return { ...shot, start, end };
  });
}
function cutLabel(time:number) {
  return String(Math.floor(time/60)).padStart(2,'0') + ':' + (time%60).toFixed(3).padStart(6,'0');
}
export function remixDraft(plan: RemixPlan, project: Project, settings: AppSettings, index?: number): VideoGenerationDraft {
  const {draft, slot, workflow} = remixTarget(settings);
  const video = project.assets.find(a => a.id === plan.videoId);
  const shots = timeline(index == null ? plan.shots : [plan.shots[index]]);
  const duration = shots[shots.length-1]?.end || 0;
  const originalStart = index == null ? 0 : plan.shots.slice(0,index).reduce((t,s)=>s.added?t:(s.from??t)+s.seconds,0);
  const useVideo = shots.some(s => !s.added);
  const cast = plan.cast.filter(c => c.imageId);
  const {ids,rows,label}=castBindings(project,cast);
  const definitions=rows.map(r=>r.definition);
  const mapping=rows.map(r=>r.label+(useVideo?' replaces '+r.source+' in <Video 1>.':' plays '+r.source+'.')).join(' ');
  let sourceTime = originalStart;
  const render = (value:string) => value.replace(/<Role (\d+)>/gu, (_,number) => {
    const role=plan.cast[Number(number)-1];
    return role?.imageId ? label(role.imageId) : role?.source || 'the performer';
  });
  let segment = {};
  const detail = shots.map((s,i) => {
    sourceTime = s.from ?? sourceTime;
    const cue = s.added ? 'Continue with the established cast and scene.' :
      'Follow <Video 1> from ' + sourceTime + 's to ' + Number((sourceTime+s.seconds).toFixed(2)) + 's.';
    if (!s.added && shots.length === 1 && draft.backend === 'comfyui') {
      segment = { clipStart: sourceTime, clipSeconds: s.seconds, remixCue: cue };
    }
    if (!s.added) sourceTime = Number((sourceTime+s.seconds).toFixed(2));
    const marker = i === 0 ? '[Shot 1]' : '[Shot '+(i+1)+'] At '+cutLabel(s.start)+',';
    return [marker, cue, render(s.action), render(s.camera), render(s.sound)].filter(Boolean).join(' ');
  });
  const headers = useVideo || ids.length ? [
    'subject_definitions:', ...definitions, ...(useVideo ? ['<Video 1> supplies blocking, camera and setting.'] : []),
    'summary:', mapping || 'Adapt the reference sequence with its original performers.',
    'retention_analysis:', useVideo ? 'Transfer movement and framing to the assigned subjects. Preserve background and other performers unless revised below.' : 'Retain each subject’s identity throughout the new action.',
    'detailed_description:',
  ] : ['integrated_multimodal_description:'];
  const prompt = [
    ...headers, ...detail,
    'overall_soundscape:', shots.map(s => render(s.sound)).filter(Boolean).join(' ') || 'Natural location ambience and synchronized action sounds.',
    'non_diegetic_music:', plan.music || 'None.',
  ].filter(Boolean).join('\n');
  return {...draft, name: (video?.name || '参考视频') + (index == null ? ' · 改编' : ' · 镜头 '+(index+1)), prompt,
    sourceDurationSec: duration,
    parameters: draft.backend === 'comfyui' ? (workflow?.mapping.parameters?.duration ? {duration} : {}) : {seconds:duration},
    h3ReferenceBinding: ids.length ? { version:1, projectId:project.id, basePrompt:prompt, renderedPrompt:prompt,
      identities:{version:1, characters:[]}, sourcePictures:ids.map((assetId,i)=>({assetId,number:i+1})) } : undefined,
    references: ids.map((assetId,slotIndex) => ({assetId, role:'character', slotIndex})),
    videoReferences: useVideo && slot ? [{assetId:plan.videoId, slotIndex:slot.slotIndex, bindingId:slot.bindingId, purpose:'remix', ...segment}] : []};
}
