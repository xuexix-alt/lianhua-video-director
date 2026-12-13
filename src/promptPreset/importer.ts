import {block,defaultPreset,roles,validatePreset,type Preset,type Vars} from './model';
import {fingerprint,secret} from './compiler';

function metadata(raw:unknown){
  return JSON.parse(JSON.stringify(raw,(k,v)=>secret.test(k)?undefined:v));
}
export function importLegacyPreset(raw:unknown,append=false){
  const data=metadata(raw);
  if(!data||!Array.isArray(data.prompts)||!Array.isArray(data.prompt_order))throw Error('缺少 prompts 或 prompt_order');
  if(data.schemaVersion!==undefined)return {preset:validatePreset(data),warnings:data.warnings||[] as string[]};
  const preset=defaultPreset();
  preset.id='legacy-'+fingerprint(data);preset.name=String(data.name||'导入预设 · '+preset.id.slice(-6));
  preset.sourceFormat='legacy-sillytavern-preset';
  const source=data.extensions?.SPreset||{};
  if(source.RegexBinding)source.RegexBinding.regexes=[];
  if(source.LogUpload)source.LogUpload.enabled=false;
  const warnings=['原始文本、脚本和供应商参数已隔离。原正则清空，封装需手动启用。'];
  const ids=new Set<string>();
  const special:Vars[]=[];
  const orders=data.prompt_order.map((g:any)=>{
    if(!Array.isArray(g.order))throw Error('无效 prompt_order');
    return {...g,order:g.order.map((x:any)=>({...x,identifier:String(x.identifier),enabled:x.enabled!==false}))};
  });
  const refs=new Set(orders.flatMap((g:any)=>g.order.map((x:any)=>x.identifier)));
  for(const p of data.prompts){
    const id=p.identifier;
    if(!id||typeof id!=='string'||ids.has(id))throw Error('缺失或重复的原始 ID');
    ids.add(id);
    if(id==='SPresetSettings'||p.name==='SPresetSettings'){special.push(p);continue;}
    if(preset.prompts.some(b=>b.identifier===id)){
      warnings.push('重名的原定义已隔离 '+id);
      for(const order of orders)for(const ref of order.order)if(ref.identifier===id)ref.identifier='legacy:'+id;
    }
    const key=preset.prompts.some(b=>b.identifier===id)?'legacy:'+id:id;
    const name=String(p.name||id);
    const item=block(key,name,'',roles.includes(p.role)?p.role:'user');
    const history=/getChatMessages|历史|长篇小说|chatHistory/i.test(name+' '+p.content);
    const group=history?'history':/nsfw|成人/i.test(name)?'mature':/人设|角色|persona|charDescription/i.test(name)?'characters':/风格|文风/.test(name)?'style':'task';
    // Legacy script bodies are archived only. The built-in history module owns the scoped data.
    Object.assign(item,{source:'imported',group,enabled:p.enabled!==false,
      injection_position:[0,1,2].includes(p.injection_position)?p.injection_position:0,
      injection_depth:Number.isSafeInteger(p.injection_depth)?p.injection_depth:0,
      injection_order:Number.isSafeInteger(p.injection_order)?p.injection_order:100,
      injection_trigger:Array.isArray(p.injection_trigger)?p.injection_trigger:[],
      marker:!!p.marker,readOnly:!!p.readOnly,system_prompt:!!p.system_prompt,forbid_overrides:!!p.forbid_overrides,
      description:'原定义已隔离 · 映射至 '+group+'。可填写影视用途的补充内容。'});
    preset.prompts.push(item);
    if(!refs.has(id)){
      warnings.push('未排序 '+id+(append?'，追加至末尾':'，保持未激活'));
      if(append)for(const g of orders)g.order.push({identifier:key,enabled:item.enabled});
    }
  }
  for(const id of refs)if(!ids.has(String(id)))warnings.push('缺少定义 '+id);
  if(orders.length)preset.prompt_order=orders.map((o:any)=>({...o,order:[...o.order,...preset.prompt_order[0].order]}));
  Object.assign(preset.extensions,{legacySPreset:source,SPresetSettings:special});
  preset.rawMetadata={legacy:data,special};
  preset.warnings=warnings;
  return {preset:validatePreset(preset),warnings};
}
export function exportPreset(p:Preset){return JSON.stringify(validatePreset(p),null,2);}
