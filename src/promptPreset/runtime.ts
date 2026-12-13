import {buildDirectorInstruction,type DirectorInstructionOptions} from '../directorInstructions';
import type {Project,TextApiConfig} from '../types';
import {defaultPreset,tasks,validatePreset,type Preset,type Vars} from './model';
import {prepare,processOutput,type Preview} from './pipeline';
import {fingerprint,redact} from './compiler';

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
export function framingFlag(config:TextApiConfig,system:string[],flag?:boolean){
  const ctx=(config as TextApiConfig&{[context]?:Context})[context];
  // Scoped director requests use the preset's one mature block. The story schema is selected separately.
  return ctx&&detect(system)?false:flag;
}
// Only reference indices, names and prior state already selected for this call.
function requestFacts(user:string){
  const request:Vars={characterCount:user.length};
  const segments=[user,...Array.from(user.matchAll(/<([a-z0-9_]+_data)>\s*([\s\S]*?)\s*<\/\1>/gi),m=>m[2])];
  const names=(list:unknown)=>Array.isArray(list)?list.slice(0,25).map(x=>x?.name).filter(x=>typeof x==='string').join('、'):'';
  for(const segment of segments){
    let d;
    try{d=JSON.parse(segment);}catch{continue;}
    if(!d||typeof d!=='object')continue;
    const facts=d.continuity||d.existingEntityCatalog||d;
    const people=names(d.characterIdentityFacts||facts.characters);
    const world=[names(facts.locations),names(facts.props)].filter(Boolean).join('、');
    if(people)request.characters='本次人物索引 · '+people;
    if(world)request.world='本次场景和道具 · '+world;
    if(typeof d.previousLastShot==='string')request.history=d.previousLastShot.slice(-1200);
    if(Array.isArray(d.sourceDialogues)){
      const speakers=d.sourceDialogues.map((x:{speaker?:string})=>x?.speaker).filter((x:unknown)=>typeof x==='string');
      if(speakers.length)request.speaker='已绑定说话人 · '+[...new Set(speakers)].join('、');
    }
    if(Array.isArray(d.currentReferences)){
      const refs=d.currentReferences.filter((r:{imageIndex?:number})=>Number.isInteger(r?.imageIndex)).slice(0,24)
        .map((r:{imageIndex:number;role:string})=>'<Picture '+r.imageIndex+'> '+String(r.role||'')).join(', ');
      if(refs)request.refs='本次参考编号 · '+refs;
    }
    if(typeof d.referenceLabels==='string'&&d.referenceLabels.trim())request.refs=d.referenceLabels.slice(0,1200);
    if(typeof d.durationSec==='number')request.duration=d.durationSec;
  }
  return request;
}
export function requestPlan(config:TextApiConfig,system:string[],user:string,metadata:Vars,mature?:boolean){
  const ctx=(config as TextApiConfig&{[context]?:Context})[context];
  if(!ctx)return;
  const opts=detect(system);if(!opts)return;
  const l=library(),preset=active(l,ctx.id);
  const chapterKey=JSON.stringify([ctx.id,ctx.chapter]);
  const facts=requestFacts(user);
  const enabled=ctx.mature&&mature!==false;
  const history=[l.variables[ctx.id],l.variables[chapterKey]].flatMap(v=>Array.isArray(v?.historyMessages)?v.historyMessages:[])
    .filter(m=>m&&typeof m.content==='string'&&(m.role==='user'||m.role==='assistant')&&(!m.mature||enabled))
    .map(({role,content})=>({role,content}));
  const plan=prepare({...opts,preset,system,user,history,matureContentEnabled:enabled,
    hasDialogue:!!facts.speaker||/<d>|"dialogue"\s*:\s*"[^"]+/.test(user),hasReferences:!!facts.refs||!!metadata.images||/<Picture \d+>|"currentReferences"\s*:\s*\[\s*\{/.test(user),
    scopes:{project:{...l.variables[ctx.id],projectName:ctx.name},chapter:l.variables[chapterKey],
      request:{...facts,chapterId:ctx.chapter}},
    provider:{provider:config.provider,model:config.model,temperature:config.temperature,max_tokens:config.maxTokens,...metadata}});
  const local=config.provider.startsWith('local_');
  if(local||config.provider==='claude'){
    for(const m of plan.messages)if(m.role==='developer'||m.role==='assistant'&&local)m.role=m.role==='developer'?'system':'user';
  }
  if(local||config.provider==='claude'){
    const systems=plan.messages.filter(m=>m.role==='system');
    const rest=plan.messages.filter(m=>m.role!=='system');
    plan.messages=[...systems,...rest];
  }
  plan.fingerprint=fingerprint([plan.messages,plan.parameters]);
  const log=(phase:string)=>{if(preset.extensions.SPreset.LogUpload.local===true)console.info('director-preset',phase,plan.task,plan.fingerprint,plan.messages.length);};
  return {plan,finish:(s:string)=>{
    const out=processOutput(s,preset);
    if(out.changed)log('normalized');
    return out.text;
  },confirm:async(signal?:AbortSignal,requestBody?:unknown)=>{
    if(l.preview[ctx.id]){
      const show=review;
      if(!show)throw Error('预览窗口未就绪，请重新打开导演台');
      if(signal?.aborted)throw new DOMException('已取消','AbortError');
      const ok=await new Promise<boolean>(resolve=>show({preview:sanitize({...plan,requestBody},config.apiKey),resolve,signal}));
      if(!ok||signal?.aborted)throw new DOMException('已取消预设请求','AbortError');
    }
    log('send');
  }};
}
