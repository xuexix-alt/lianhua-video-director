import {compileDirectorPreset,fingerprint,type Message} from './compiler';
import {defaultPreset,type Input,type Preset,type Vars} from './model';

// Restrict replacements to user-authored guidance, never task data, locks or model JSON.
export function applyRules(value:string,preset:Preset,warnings:string[]){
  const r=preset.extensions.SPreset.RegexBinding;
  if(!r.enabled||!Array.isArray(r.regexes))return value;
  for(const rule of r.regexes.slice(0,24)){
    if(!rule||rule.disabled||rule.placement!=='guidance')continue;
    const find=String(rule.findRegex||'');
    const replacement=String(rule.replaceString||'');
    // Single, non-repeating literal/class sequences with optional anchors.
    if(!find||find.length>100||/[()*+?{}|\\]/.test(find)||replacement.length>120||replacement.includes('$')||value.length>12000){
      warnings.push('正则超出安全子集 '+String(rule.scriptName||''));continue;
    }
    try{
      const next=value.replace(new RegExp(find,'gu'),()=>replacement);
      if(next.length<=16000)value=next;else warnings.push('忽略过长的替换结果');
    }catch{warnings.push('无效正则 '+find);}
  }
  return value;
}
export function prepare(input:Input){
  const p=input.preset||defaultPreset();
  const ext=p.extensions.SPreset;
  const trace=compileDirectorPreset({...input,preset:p});
  const {warnings}=trace;
  const history=trace.messages.filter(m=>m.sourceBlockId==='history'&&m.sourceBlockName==='上下文');
  let messages=trace.messages;
  const squash=ext.ChatSquash;
  if(squash.enabled&&history.length){
    const format=(m:Message)=>String((m.role==='user'?squash.user_prefix:squash.char_prefix)||'')+m.content+
      String((m.role==='user'?squash.user_suffix:squash.char_suffix)||'');
    const combined=history.map(format).join(String(squash.squashed_separator_string??'\n'));
    messages=messages.flatMap(m=>m===history[0]?[{...m,role:'user' as const,content:combined}]:history.includes(m)?[]:[m]);
  }
  const changes:string[]=[];
  messages=messages.map(m=>{
    const b=p.prompts.find(x=>x.identifier===m.sourceBlockId);
    if(!b||b.readOnly||b.forbid_overrides||b.source!=='user'||!['system','developer'].includes(m.role))return m;
    let content=applyRules(m.content,p,warnings);
    if(ext.FinalRequestProcessing.enabled)content=content.replace(/\r\n/g,'\n').trim();
    if(content!==m.content)changes.push(b.name+' '+m.content.length+' → '+content.length);
    return {...m,content};
  }).filter(m=>m.content||m.sourceBlockId==='input');
  const tools=ext.ToolBindings;
  const bindings=tools.enabled&&Array.isArray(tools.tools)?tools.tools.filter(t=>t?.enabled&&typeof t.id==='string').map(t=>({
    id:t.id,available:!!input.authorizedTools?.includes(t.id)
  })):[];
  if(bindings.some(t=>!t.available))warnings.push('未注册或未授权的工具不可用');
  if(ext.LogUpload.enabled)warnings.push('本版本不外传日志');
  const parameters:Vars={...input.provider};
  if(p.parameters.mode==='override'){
    for(const [k,v] of Object.entries(p.parameters)){
      if(k==='mode'||v==='inherit_provider')continue;
      if(k==='max_tokens'&&typeof v==='number'&&Number.isSafeInteger(v)&&v>0&&v<=Number(parameters.max_tokens)&&!String(parameters.provider).startsWith('local_'))parameters[k]=v;
      else warnings.push('未覆盖 '+k+'，沿用调用方参数');
    }
  }
  return {...trace,messages,changes,bindings,parameters,fingerprint:fingerprint([messages,parameters])};
}
export type Preview=ReturnType<typeof prepare> & {requestBody?:unknown};
export function processOutput(text:string,preset?:Preset){
  const ext=preset?.extensions.SPreset;
  let result=text;
  if(ext?.OutputPreprocessing.enabled){
    const inner=text.trim().match(/^\x60{3}(?:json)?\s*([\s\S]*?)\s*\x60{3}$/i)?.[1];
    if(inner)try{JSON.parse(inner);result=inner;}catch{/* ordinary text stays untouched */}
  }
  if(ext?.ForcedPostProcessing.enabled&&ext.ForcedPostProcessing.mode==='json'){
    try{JSON.parse(result);result=result.trim();}catch{/* caller owns schema diagnostics */}
  }
  return {original:text,text:result,changed:text!==result};
}
