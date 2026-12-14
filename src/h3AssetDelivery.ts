import type {Project,ReferenceAsset} from './types';
import type {VideoGenerationDraft} from './videoGenerationTypes';
import type {ComfyVideoNodeMap} from './comfyuiVideo';
import {isNsfwPrivateProfileAsset} from './nsfwPrivateAssets';

import {maskVideoPictureReferenceLiterals,videoPictureReferencePattern} from './videoPictureReferences';
import {serializeAuthoredH3Prompt} from './h3DeliverySections';
import {purpose} from './directorReferences';
export type AssetMod={name:string;strength:number;count:number;server:string};
export type Delivery={base:string;rendered:string;mods:AssetMod[]};
export function shortUse(text?:string){
  return (text||'').replace(/<\s*(?:Picture|Video|Audio|Subject)\s*\d+\s*>/gi,'').replace(/[|\r\n]+/g,' ').trim().slice(0,160);
}
export function usableAsset(a?:ReferenceAsset){
  return a&&!a.missing&&!isNsfwPrivateProfileAsset(a)?a:undefined;
}
export function assetDirections(p:Project,d:VideoGenerationDraft,numbers:number[],server?:string):Delivery|undefined{
  const rows=d.references.map((r,i)=>({role:r.role,a:usableAsset(p.assets.find(a=>a.id===r.assetId)),n:numbers[i]}));
  const mods:AssetMod[]=[],lines:string[]=[];
  let offset=0;
  const starts=new Map<string,number>();
  for(const {a} of rows){
    const m=a?.h3CloudMod;
    if(!server||!m)continue;
    if(m.server!==server)throw Error('参考图的 RefMod 属于另一个 ComfyUI 环境，请重新选择或解除绑定。');
    if(!m.name||m.name==='(none)'||!Number.isInteger(m.count)||m.count<1||m.count>32||!Number.isFinite(m.strength)||m.strength<=0||m.strength>1)throw Error('请核对 RefMod 图数和权重。');
    const old=mods.find(v=>v.name===m.name);
    if(old){
      if(old.strength!==m.strength||old.count!==m.count)throw Error('同一 RefMod 的权重或图数不一致。');
      continue;
    }
    if(mods.length>=8)throw Error('Easy H3 最多绑定 8 个 RefMod。');
    mods.push({...m});
    starts.set(m.name,offset+1);
    for(let i=0;i<m.count;i++)lines.push('Reference direction <Picture '+(++offset)+'>: '+(shortUse(a?.h3Use||a?.visualAnchor)||'Preserve the visual identity of this reference.'));
  }
  const base=d.prompt;
  let body=base;
  if(offset)for(const match of [...maskVideoPictureReferenceLiterals(base).matchAll(videoPictureReferencePattern())].reverse()){
    const n=Number(match[1]??match[2]??match[3]);
    if(!numbers.includes(n))throw Error('正文含有未映射的 Picture 编号，请先核对再使用 RefMod。');
    body=body.slice(0,match.index)+'<Picture '+(n+offset)+'>'+body.slice(match.index!+match[0].length);
  }
  for(const {a,n,role} of rows){
    if(!a||!n)continue;
    const start=a.h3CloudMod&&starts.get(a.h3CloudMod.name);
    const use=role==='first-frame'?'opening composition and pose':role==='last-frame'?'ending composition and pose':
      role==='character'||role==='subject'?'facial features, hairstyle and wardrobe':role==='scene'?'spatial layout and lighting':purpose(a);
    const text=shortUse(a.h3Use||a.visualAnchor||(d.source?.promptFormat==='h3'?use:''));
    const tag='Reference direction <Picture '+(n+offset)+'>:';
    const inRemix=body.split('\n').some(line=>line.startsWith('<Subject ')&&line.includes('<Picture '+(n+offset)+'> for '));
    if((text||start)&&!body.includes(tag)&&!inRemix)lines.push(tag+' '+text+(start?' | Same subject as <Picture '+start+'>.':''));
  }
  if(!lines.length)return;
  const header=/^subject_definitions\s*[:：][ \t]*/m;
  if(!header.test(body))body=serializeAuthoredH3Prompt(body,{mode:'full-reference',language:d.source?.language});
  const rendered=body.replace(header,match=>match+'\n'+lines.join('\n')+'\n');
  return {base,rendered,mods};
}
export function installAssetMods(nodes:ComfyVideoNodeMap,media:string|undefined,mods?:AssetMod[]){
  if(!mods?.length)return;
  const setups=Object.values(nodes).filter(n=>n.class_type==='FeiHouEasyH3Setup'&&Array.isArray(n.inputs.h3_media)&&n.inputs.h3_media[0]===media);
  if(!media||setups.length!==1||setups[0].inputs.refmods!=null||mods.length>8)throw Error('无法安全接入资产 RefMod，请使用独立的 Easy H3 参考副本。');
  const inputs:Record<string,unknown>={show_info:false,max_total_tokens:0};
  for(let i=1;i<=8;i++){
    const m=mods[i-1];
    inputs['mod_'+i]=m?.name||'(none)';
    inputs['strength_'+i]=m?.strength??1;
    inputs['copies_'+i]=1;
    inputs['components_'+i]='Visual';
    inputs['visual_strength_'+i]=inputs['audio_strength_'+i]=1;
  }
  let id=900001;
  while(nodes[id])id++;
  nodes[id]={class_type:'MiniMaxH3RefModsLoader',inputs};
  setups[0].inputs.refmods=[String(id),0];
}
