import {buildDirectorInstruction} from '../directorInstructions';
import {block,defaultPreset,roles,styles,validatePreset,type Condition,type Input,type Role,type Scope,type Vars} from './model';

export type Message={role:Role;content:string;sourceBlockId:string;sourceBlockName:string};
const dataIds=['characters','history','speaker','world','refs'];
export const secret=/password|secret|authorization|api[_-]?key|access[_-]?token|^token$|credential|baseurl|endpoint|__proto__|constructor|prototype/i;
export const redact=(v:string)=>v.replace(/(?:https?|file):\/\/[^\s"'<>]+|data:[^, ]+;base64,[\w+/=]+|(?:sk-|Bearer\s+)[\w.-]{6,}|(?:password|api[_-]?key|access[_-]?token|authorization|secret)["']?\s*[:=]\s*["']?[^"'\s,}]+/gi,'[已隐藏]');
export function fingerprint(value:unknown){
  const text=JSON.stringify(value);let hash=2166136261;
  for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
  return (hash>>>0).toString(16).padStart(8,'0');
}
export function compileDirectorPreset(input:Input){
  const preset=validatePreset(input.preset||defaultPreset());
  const ext=preset.extensions.SPreset;
  const warnings:string[]=[];
  const warn=(s:string)=>{if(!warnings.includes(s))warnings.push(s);};
  const vars:Vars=Object.create(null);
  const privateKey=(key:string)=>secret.test(key)||(!input.matureContentEnabled&&/mature|nsfw/i.test(key));
  const clean=(value:unknown):unknown=>value&&typeof value==='object'
    ?JSON.parse(JSON.stringify(value,(key,v)=>privateKey(key)?undefined:v)):value;
  const origins:Record<string,{scope:Scope;overridden:boolean}>=Object.create(null);
  const set=(scope:Scope,key:string,value:unknown)=>{
    if(privateKey(key))return;
    origins[key]={scope,overridden:!!origins[key]};vars[key]=clean(value);
  };
  for(const scope of ['preset','project','chapter','request','runtime'] as Scope[]){
    const values=scope==='preset'?preset.variables:input.scopes?.[scope];
    for(const [k,v] of Object.entries(values||{}))if(k!=='historyMessages')set(scope,k,v);
  }
  set('runtime','task',input.task);set('runtime','language',input.descriptionLanguage||'zh');
  set('runtime','mode',input.h3Mode||'');
  if(input.matureContentEnabled)set('runtime','enable_nsfw',true);
  function condition(c?:Condition,depth=0):boolean{
    if(!c)return true;
    if(depth>12)throw Error('条件嵌套超过上限');
    switch(c.type){
      case 'always':return true;
      case 'task-is':return input.task===c.value;
      case 'h3-mode-is':return !!input.h3Mode&&input.h3Mode===c.value;
      case 'mature-content-enabled':return input.matureContentEnabled;
      case 'has-reference-assets':return !!input.hasReferences;
      case 'has-dialogue':return !!input.hasDialogue;
      case 'custom-flag':return !!c.key&&c.key in vars&&vars[c.key]===c.equals;
      case 'all':case 'any':{
        const results=c.conditions?.map(x=>condition(x,depth+1));
        return !!results&&(c.type==='all'?results.every(Boolean):results.some(Boolean));
      }
      case 'not':return !!c.condition&&!condition(c.condition,depth+1);
      default:throw Error('未知条件 '+c.type);
    }
  }
  let budget=4000;
  function expand(text:string,path:string[]=[]):string{
    if(path.length>8){warn('变量嵌套超过 8 层');return '';}
    return text.replace(/\{\{([^{}]{1,2048})\}\}/g,(_,expr:string)=>{
      if(--budget<0)throw Error('宏展开超过预算');
      const [op,key,...pieces]=expr.split('::');
      if(op==='setvar'&&key){set('runtime',key,pieces.join('::'));return '';}
      if(!['getvar','if'].includes(op)||!key){warn('未支持宏 '+op);return '';}
      if(op==='if')return (vars[key]?pieces[0]:pieces[1])||'';
      if(path.includes(key)){warn('循环引用 '+key);return '';}
      if(!(key in vars)){if(!pieces.length)warn('未定义变量 '+key);return pieces.join('::');}
      const s=typeof vars[key]==='string'?vars[key] as string:JSON.stringify(vars[key])||'';
      return ext.MacroNest.enabled&&['preset','runtime'].includes(origins[key].scope)&&s.includes('{{')?expand(s,[...path,key]):s;
    });
  }
  const guidance=buildDirectorInstruction(input);
  const texts:Record<string,string>=Object.create(null);
  for(const l of guidance.layers)texts[l.id==='core'?'director':l.id.split('-')[0]]=l.text;
  const contract=input.system.map(s=>s.split(guidance.text).join('').trim()).filter(Boolean);
  const group=preset.prompt_order.find(g=>String(g.character_id)===String(input.characterId))||preset.prompt_order[0];
  const entries=new Map(preset.prompts.map(b=>[b.identifier,b]));
  const orderedBlocks:{id:string;name:string;role:Role;injectionPosition:number;injectionDepth:number;injectionOrder:number;skippedReason?:string}[]=[];
  const hist=entries.get('history');
  let allowHistory=false;
  try{allowHistory=!!hist?.enabled&&condition(hist.condition)&&group.order.some(x=>x.identifier==='history'&&x.enabled)
    &&(!hist.taskTypes?.length||hist.taskTypes.includes(input.task))&&(!hist.injection_trigger.length||hist.injection_trigger.includes(input.trigger||input.task))
    &&(hist.group!=='mature'||input.matureContentEnabled);}catch{/* trace below */}
  const history=(allowHistory?input.history||[]:[]).filter(m=>m.role==='user'||m.role==='assistant').slice(-20)
    .map(m=>({...m,content:m.content.slice(-2000),sourceBlockId:'history',sourceBlockName:'上下文'}));
  const pending:{at:number;rank:number;msg:Message}[]=[];
  const used=new Set<string>();
  const order=[...group.order];
  if(ext.MessageInjections.enabled&&Array.isArray(ext.MessageInjections.items)){
    ext.MessageInjections.items.forEach((v,i)=>{
      const id='injection-'+i;
      if(!v||typeof v.content!=='string'||!roles.includes(v.role)||entries.has(id)){warn('无效动态消息 '+i);return;}
      const b={...block(id,id,'','user'),...v,identifier:id,source:'user'};
      entries.set(id,b);order.push({identifier:id,enabled:true});
    });
  }
  const special=entries.get('mature');
  let matched=false;
  try{matched=!!special&&condition(special.condition)&&(!special.taskTypes?.length||special.taskTypes.includes(input.task))&&(!special.injection_trigger.length||special.injection_trigger.includes(input.trigger||input.task));}catch{/* reported by block trace */}
  const customMature=matched&&input.matureContentEnabled&&preset.useMatureStyle&&preset.matureStyle.trim()&&
    entries.get('mature')?.enabled&&order.some(x=>x.identifier==='mature'&&x.enabled);
  for(const item of order){
    const id=item.identifier;
    if(id==='contract'||id==='input')continue;
    const b=entries.get(id);
    if(!b){warn('顺序引用缺失 '+id);continue;}
    const trace={id,name:b.name,role:b.role,injectionPosition:b.injection_position,injectionDepth:b.injection_depth,injectionOrder:b.injection_order,skippedReason:''};
    orderedBlocks.push(trace);
    if(used.has(id)||id==='SPresetSettings'||b.marker){trace.skippedReason='标记或重复引用';continue;}
    if(!item.enabled||!b.enabled){trace.skippedReason='已停用';continue;}
    if((id==='mature'||b.group==='mature')&&!input.matureContentEnabled){trace.skippedReason='项目开关关闭';continue;}
    if(b.taskTypes?.length&&!b.taskTypes.includes(input.task)||b.injection_trigger.length&&!b.injection_trigger.includes(input.trigger||input.task)){trace.skippedReason='任务不匹配';continue;}
    try{if(!condition(b.condition)){trace.skippedReason='条件不满足';continue;}}catch(e){warn(String(e));trace.skippedReason='未知条件';continue;}
    used.add(id);
    const data=dataIds.includes(id)||id.startsWith('injection-')||/\{\{(?:getvar|if)::/.test(b.content);
    if(id==='style'&&customMature){trace.skippedReason='采用项目成熟题材文风';continue;}
    const style=id==='style'?(preset.style==='custom-style'?preset.customStyle:styles[preset.style]):'';
    const content=[texts[id],style,id==='mature'&&customMature?preset.matureStyle:'',expand(b.content)].filter(Boolean).join('\n').trim();
    if(!content){trace.skippedReason=id==='init'?'变量已初始化':'本任务无对应资料';continue;}
    if(content.includes('<%')){warn('已隔离脚本 '+b.name);trace.skippedReason='不执行脚本';continue;}
    const role=data&&['developer','system'].includes(b.role)?'user':b.role;
    trace.role=role;
    const at=b.injection_position===1?Math.max(0,history.length-b.injection_depth)+1:b.injection_position===2?history.length+2:0;
    pending.push({at,rank:b.injection_order,msg:{role,content,sourceBlockId:id,sourceBlockName:b.name}});
  }
  const messages:Message[]=[];
  pending.sort((a,b)=>a.at-b.at||a.rank-b.rank);
  for(let i=0;i<=history.length+2;i++){
    messages.push(...pending.filter(x=>x.at===i).map(x=>x.msg));
    if(history[i-1])messages.push(history[i-1]);
  }
  for(const id of ['contract','input']){
    const name=id==='contract'?'调用方协议':'本次输入';
    const role=id==='contract'?'system':'user';
    orderedBlocks.push({id,name,role,injectionPosition:2,injectionDepth:0,injectionOrder:999});
    for(const content of id==='contract'?contract:[input.user])messages.push({role,content,sourceBlockId:id,sourceBlockName:name});
  }
  return {messages,orderedBlocks,resolvedVariables:vars,origins,warnings,presetId:preset.id,presetVersion:preset.presetVersion,
    fingerprint:fingerprint(messages),task:input.task};
}
export type Compiled=ReturnType<typeof compileDirectorPreset>;
