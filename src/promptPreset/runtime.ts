import {buildDirectorInstruction,type DirectorInstructionOptions} from '../directorInstructions';
import type {Project,TextApiConfig} from '../types';
import {defaultPreset,tasks,validatePreset,type Preset,type Vars} from './model';
import {prepare,processOutput,type Preview} from './pipeline';
import {redact} from './compiler';

export type Library={presets:Preset[];defaultId:string;pins:Record<string,string>;variables:Record<string,Vars>;preview:Record<string,boolean>};
const storageKey='lh-presets-v1';
export function library():Library{
  const saved=typeof localStorage!=='undefined'&&localStorage.getItem(storageKey);
  return saved?JSON.parse(saved):{presets:[],defaultId:'builtin',pins:{},variables:{},preview:{}};
}
export function active(l:Library,id:string){
  return l.presets.find(x=>x.id===(l.pins[id]||l.defaultId))||defaultPreset();
}
export function saveLibrary(l:Library){
  const previous=library();
  for(const p of l.presets)validatePreset(p,previous.presets.find(v=>v.id===p.id));
  localStorage.setItem(storageKey,JSON.stringify(l));
}
const context=Symbol('director-preset');
type Context={id:string;chapter:string;mature:boolean;name:string};
export function scoped(config:TextApiConfig,p:Project,chapter?:string){
  const value:Context={id:p.id,chapter:chapter||p.activeChapterId||'',name:p.name,mature:p.storyAnalysisNsfwEnabled===true};
  return {...config,[context]:value};
}
const variants:DirectorInstructionOptions[]=[
  ...tasks.map(task=>({task})),
  {task:'h3-delivery',includeExample:false},
  ...(['ref2va','t2va','i2va','fl2va','l2va'] as const).flatMap(h3Mode=>
    (['zh','en'] as const).map(descriptionLanguage=>({task:'h3-delivery' as const,h3Mode,finalFormat:true,descriptionLanguage})))
];
const matchers=variants.map(opts=>({opts,text:buildDirectorInstruction(opts).text})).sort((a,b)=>b.text.length-a.text.length);
export function detect(system:string[]){
  return matchers.find(m=>system.some(s=>s.includes(m.text)))?.opts;
}
export type Gate={preview:Preview;resolve:(ok:boolean)=>void;signal?:AbortSignal};
let review:((g:Gate)=>void)|undefined;
export function registerReview(fn:(g:Gate)=>void){review=fn;return ()=>{if(review===fn)review=undefined;};}
export function sanitize<T>(input:T,key=''):T{
  return JSON.parse(JSON.stringify(input,(_,v)=>typeof v==='string'?redact(key?v.split(key).join('[已隐藏]'):v):v));
}
export function requestPlan(config:TextApiConfig,system:string[],user:string,metadata:Vars,mature?:boolean){
  const ctx=(config as TextApiConfig&{[context]?:Context})[context];
  if(!ctx)return;
  const opts=detect(system);if(!opts)return;
  const l=library(),preset=active(l,ctx.id);
  const chapterKey=JSON.stringify([ctx.id,ctx.chapter]);
  const plan=prepare({...opts,preset,system,user,matureContentEnabled:ctx.mature&&mature!==false,
    hasDialogue:/<d>|"dialogue"\s*:\s*"[^"]+/.test(user),hasReferences:!!metadata.images||/<Picture \d+>|"currentReferences"\s*:\s*\[\s*\{/.test(user),
    scopes:{project:{...l.variables[ctx.id],projectName:ctx.name},chapter:l.variables[chapterKey],
      request:{chapterId:ctx.chapter,characterCount:user.length}},
    provider:{provider:config.provider,model:config.model,temperature:config.temperature,max_tokens:config.maxTokens,...metadata}});
  const local=config.provider.startsWith('local_');
  if(local||config.provider==='claude'){
    for(const m of plan.messages)if(m.role==='developer'||m.role==='assistant'&&local)m.role=m.role==='developer'?'system':'user';
  }
  const log=(phase:string)=>{if(preset.extensions.SPreset.LogUpload.local===true)console.info('director-preset',phase,plan.task,plan.fingerprint,plan.messages.length);};
  return {plan,finish:(s:string)=>{
    const out=processOutput(s,preset);
    if(out.changed)log('normalized');
    return out.text;
  },confirm:async(signal?:AbortSignal)=>{
    if(l.preview[ctx.id]){
      const show=review;
      if(!show)throw Error('预览窗口未就绪，请重新打开导演台');
      if(signal?.aborted)throw new DOMException('已取消','AbortError');
      const ok=await new Promise<boolean>(resolve=>show({preview:sanitize(plan,config.apiKey),resolve,signal}));
      if(!ok||signal?.aborted)throw new DOMException('已取消预设请求','AbortError');
    }
    log('send');
  }};
}
