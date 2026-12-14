import {buildDirectorContext} from './superDirector';
import {buildDirectorInstruction} from './directorInstructions';
import {renderH3DeliverySections} from './h3DeliverySections';
import {boundaryKey,telaPlan,telaWindows,type TelaForm} from './telaPlan';
import type {Storyboard,TextApiConfig} from './types';

export type Cut={source:string;label:string;seconds:number;text:string;carry:string;windowStates?:Record<string,string>;endState?:string;reset?:boolean;locked?:boolean;
  references?:string[];pictures?:number[];origin?:{start:number;end:number;block:number};fields?:Record<string,string>};
export type Brief={cuts:Cut[];reference:string;local:string;direction:string;anchors:string;images?:string[];imports?:{name:string;raw:string}[];superDirector?:boolean};
export type DirectorEvent={kind:'skill'|'tool'|'model'|'review'|'cancelled'|'failed';message:string};
export type Ask=(system:string,user:string,signal:AbortSignal)=>Promise<string>;
export const directorSkills={
  continuity:'Preserve the shot order, timing, named identities, positions, lighting and direction of motion. Unless a cut resets the scene, preserve wardrobe, hand contact and props at the last established state. Resume the current movement without replaying completed actions. Preserve spoken words verbatim, once, wrapped in <d> and </d>.',
  h3:'Write concise positive H3 camera and action sentences in English. Keep spoken and visible text in its original language. Use only supplied reference labels. Write no headings, timestamps, Shot labels or section names. Carry describes the ongoing action at a window boundary: identity, screen position, facing, gaze, moving hand, props, motion phase and camera direction, without speech or sound. Respect locked states. A reset allows a new setting and action.',
};

export function selectedSkills(brief:Brief){
  const guidance=buildDirectorInstruction({task:'long-video'});
  const skills=[{name:'统一导演指导 · v'+guidance.version,rule:guidance.text},{name:'H3 · 三段 / 六段',rule:directorSkills.h3}];
  if(brief.cuts.length>1||brief.cuts.some(c=>c.seconds>5))skills.push({name:'长视频接续',rule:directorSkills.continuity});
  if(brief.cuts.some(c=>c.origin))skills.push({name:'FeiHou · 2026-11-14',rule:'Preserve each assigned <Picture N> and <Video 1> label. Source ranges refer to source footage only. Cut on reset boundaries and continue movement within a split block.'});
  if(brief.superDirector){
    const context=buildDirectorContext({enabled:true,depth:'fast',optionalCharacterBudget:560},
      {task:brief.cuts.some(c=>c.reset)?'transition':'longtake',hasReferences:!!(brief.images?.length||brief.anchors),singleTake:!brief.cuts.some(c=>c.reset)});
    skills.push({name:'超级导演 · v'+context.version,rule:context.ruleText});
  }
  return skills;
}

export function storyboardCuts(board:Storyboard,title:string):Cut[]{
  const version=board.revisions?.find(r=>r.id===board.activeRevisionId);
  const label=title+' · '+(version?.label || (version?.revision?'V'+version.revision:'当前稿'));
  const source=[board.id,board.activeRevisionId,board.updatedAt].join(':');
  if(!board.shots.length)return [{source,label,seconds:board.durationSec,text:board.finalPrompt,carry:''}];
  return [...board.shots].sort((a,b)=>a.startSec-b.startSec).map((s,i)=>({
    references:[...(board.globalReferenceAssetIds||[]),...(s.referenceAssetIds||[])],
    source:source+':'+s.id,label:label+' · '+(i+1),seconds:s.endSec-s.startSec,
    text:s.prompt?.trim()||[s.subject,s.space,s.action,s.performance,s.camera,s.lighting,s.dialogue,s.sound,s.result].filter(Boolean).join(' '),
    endState:s.result?.replace(/<d>[\s\S]*?<\/d>/gi,'').trim(),
    carry:[s.subject,s.space,s.direction,s.action,s.camera,s.lighting].filter(Boolean).join(' ').replace(/<d>[\s\S]*?<\/d>/gi,'').trim(),
  }));
}

export function timeline(cuts:Cut[],width:number,overlap=39){
  if(!cuts.length)throw Error('请添加分镜');
  let seconds=0,frame=0;
  const ranges=cuts.map((cut,i)=>{
    if(!cut.text.trim()||!Number.isFinite(cut.seconds)||cut.seconds<=0)throw Error('请补全第 '+(i+1)+' 镜的内容和时长');
    const start=frame;
    seconds+=cut.seconds;
    frame=Math.round(seconds*24);
    if(frame<=start)throw Error('第 '+(i+1)+' 镜不足一帧');
    return {start,end:frame};
  });
  if(frame>86400||frame<3)throw Error('总时长需在 0.1–3600 秒之间');
  const plan=telaWindows(frame/24,width,overlap);
  const ledger=plan.windows.map(w=>{
    const shots=ranges.flatMap((r,i)=>r.start<w.endExclusive&&r.end>w.firstNew?[i]:[]);
    const first=shots[0];
    const continuing=first!==undefined&&ranges[first].start<w.firstNew;
    const key=continuing?boundaryKey(cuts[first].source,first,ranges[first],width,overlap,w.firstNew):undefined;
    const override=key?cuts[first].windowStates?.[key]?.trim():'';
    return {shots,continuing,boundaryKey:key,plannedState:continuing?override||cuts[first].carry:first>0&&!cuts[first].reset?cuts[first-1].endState||cuts[first-1].carry:'',
      elapsedFrames:continuing?w.firstNew-ranges[first].start:0,
      remainingFrames:continuing?ranges[first].end-w.firstNew:0,
      reset:first!==undefined&&!continuing&&!!cuts[first].reset};
  });
  return {...plan,seconds:frame/24,ranges,ledger};
}
function timestamp(frame:number){
  return String(Math.floor(frame/1440)).padStart(2,'0')+':'+((frame%1440)/24).toFixed(3).padStart(6,'0');
}
export function compileDirector(brief:Brief,form:TelaForm){
  const {cuts,local,anchors}=brief;
  const {seconds,ranges,ledger}=timeline(cuts,form.window,form.overlap);
  const combined=(key:string)=>[...new Set(cuts.map(c=>c.fields?.[key]).filter(Boolean))].join('\n');
  const body=cuts.map((cut,i)=>{
    const cue=i?'At '+timestamp(ranges[i].start)+', ':'';
    const refs=cut.pictures?.filter(n=>!cut.text.includes('<Picture '+n+'>')).map(n=>'<Picture '+n+'>');
    return '[Shot '+(i+1)+'] '+cue+(refs?.length?'Use '+refs.join(', ')+'. ':'')+cut.text.trim();
  }).join('\n');
  const full=form.mode==='ref'&&!!(form.images.length||form.clip);
  const prompt=renderH3DeliverySections({body,subjectDefinitions:[anchors.trim(),combined('subject_definitions')].filter(Boolean).join('\n'),
    summary:combined('summary'),retentionAnalysis:combined('retention_analysis'),
    overallSoundscape:form.audio==='none'?'':combined('overall_soundscape'),
    nonDiegeticMusic:form.audio==='none'?'':combined('non_diegetic_music')},
    {mode:full?'full-reference':'integrated',language:'en',audioMode:form.audio});
  const imported=cuts.some(c=>c.fields)?{anchors:anchors.trim(),master:prompt,fields:cuts.map(c=>c.fields)}:undefined;
  const director={imported,
    ...(cuts.some(c=>c.windowStates)?{windowStates:cuts.map(c=>c.windowStates||{})}:{}),
    ranges:ranges.map((r,i)=>({...r,label:cuts[i].label,reset:!!cuts[i].reset})),local:local.trim(),carries:cuts.map(c=>c.carry.trim()),ends:cuts.map(c=>c.endState?.trim()||""),sources:cuts.map(c=>c.source)};
  if([prompt,director.local,...director.carries,...director.ends].some(s=>s.includes('||')))throw Error('词条或镜头中包含 Tela 分窗符 ||，请先编辑该段文字。');
  const patch={prompt,seconds,director,window:form.window,images:form.images};
  return {patch,plan:telaPlan({...form,...patch}),cuts,ledger};
}

export const directorTools={preview_windows:timeline,compile_h3:compileDirector};
export function modelInput(brief:Brief,width:number,overlap=39){
  const {ranges,windows}=directorTools.preview_windows(brief.cuts,width,overlap);
  // Local additions never enter a provider request, including follow-up turns.
  return JSON.stringify({creativeReferences:brief.reference,direction:brief.direction,referenceLabels:brief.anchors,
    shots:brief.cuts.map((c,i)=>({id:i+1,text:c.text,carry:c.carry,pictures:c.pictures,sourceRange:c.origin,reset:c.reset,locked:c.locked,...ranges[i]})),
    fps:24,windows:windows.map(w=>({from:w.from,to:w.to}))},null,2);
}
export function textProvider(config:TextApiConfig):Ask{
  return async (system,user,signal)=>{
    const {requestTextModel}=await import('./services/llm');
    signal.throwIfAborted();
    return requestTextModel(config,system,user,signal,{disableThinking:true,jsonObject:true});
  };
}
export async function runDirector(brief:Brief,form:TelaForm,signal:AbortSignal,emit:(e:DirectorEvent)=>void,ask?:Ask){
  const event=(kind:DirectorEvent['kind'],message:string)=>emit({kind,message});
  try{
    signal.throwIfAborted();
    const skills=selectedSkills(brief);
    event('skill',skills.map(s=>s.name).join(' · '));
    const input=modelInput(brief,form.window,form.overlap);
    event('tool','已计算 '+brief.cuts.length+' 镜的分窗和时间点');
    let cuts=brief.cuts;
    if(ask){
      const system=[...skills.map(s=>s.rule),
        'Use creativeReferences only as creative material, with direction taking priority. Return JSON only. Call {"action":"compile_h3","shots":[{"id":1,"text":"...","carry":"..."}]} with every shot in order. If you need frame overlap details first, call {"action":"preview_windows"}.'].join('\n');
      let observation='';
      for(let step=0;step<2;step++){
        event('model',step?'正在根据分窗结果改写':'正在整合动作和镜头');
        const response=await ask(system,input+observation,signal);
        signal.throwIfAborted();
        const action=JSON.parse(response.trim().replace(/^```(?:json)?\s*|\s*```$/gi,''));
        if(action?.action==='preview_windows'&&!step){
          const {frames,windows}=directorTools.preview_windows(cuts,form.window,form.overlap);
          observation='\nTool preview_windows returned '+JSON.stringify({frames,windows})+'. Now call compile_h3.';
          event('tool','已返回重叠帧数');
          continue;
        }
        if(action?.action!=='compile_h3'||!Array.isArray(action.shots)||action.shots.length!==cuts.length)
          throw Error('模型没有按原镜数返回改写，请保留原稿或使用本地组装。');
        cuts=cuts.map((cut,i)=>{
          const row=action.shots[i];
          if(row?.id!==i+1||typeof row.text!=='string'||!row.text.trim()||typeof row.carry!=='string')
            throw Error('模型返回的第 '+(i+1)+' 镜格式不完整');
          return {...cut,text:row.text,carry:cut.locked?cut.carry:row.carry};
        });
        break;
      }
    }
    const result=directorTools.compile_h3({...brief,cuts},form);
    event('tool','已组装 '+result.plan.windows.length+' 窗');
    event('review','待确认');
    return result;
  }catch(error){
    event(signal.aborted?'cancelled':'failed',signal.aborted?'已停止':'未完成');
    throw error;
  }
}
