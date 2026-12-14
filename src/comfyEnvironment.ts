import type {ComfyVideoConfig,ComfyVideoWorkflowPreset as Workflow} from './videoGenerationTypes';
import {normalizeComfyVideoWorkflowJson,parseComfyVideoWorkflow} from './comfyuiVideo';
import {isVideoWorkflowConnection,updateVideoWorkflowInput,validateVideoWorkflowPreset,inspectVideoWorkflowWarnings} from './videoWorkflowLibrary';

export type ModelBinding={nodeId:string;inputName:string;kind:string;original:string;value:string};
export type Field={type:string;required:boolean;choices?:string[];formats?:Record<string,string[]>;branches?:Record<string,string[]>;children?:string[];childType?:string;min?:number;max?:number};
type Schema={fields:Record<string,Field>;outputs?:string[];sink:boolean};
export type Environment={at:number;gpu:string;version:string;folders:string[];loras?:string[];nodes:Record<string,Schema>;complete:boolean;notes:string[]};
export type Connection=Pick<ComfyVideoConfig,'baseUrl'|'apiKey'|'promptPath'>;
export function environmentId(raw:string){
  try{
    const u=new URL(raw.trim());
    if(!/^https?:$/.test(u.protocol)||u.username||u.password||u.search||u.hash)return '';
    return u.href.replace(/\/+$/,'');
  }catch{return '';}
}
const file=/\.(safetensors|ckpt|gguf|onnx|pt|pth|bin|sft|pt2)$/i;
const media=/^(image|video|audio|file|upload|filename_prefix|images)$/i;
const isModel=(name:string,value:string)=>/^mod_[1-8]$/.test(name)||file.test(value)||/(?:ckpt|unet|lora|vae|control_net|clip|model|encoder|checkpoint|diffusion|upscale|ipadapter|gguf)(?:_name\d*|_file|_path)?$/i.test(name);
const obj=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const strings=(v:unknown)=>Array.isArray(v)?v.filter((s):s is string=>typeof s==='string'):[];
// Cache input contracts, never defaults, uploaded filenames, prompts or headers.
function schema(raw:unknown):Schema|undefined{
  if(!obj(raw)||!obj(raw.input))return;
  const fields:Record<string,Field>=Object.create(null);
  for(const group of ['required','optional']){
    const inputs=raw.input[group];
    if(!obj(inputs))continue;
    for(const [key,spec] of Object.entries(inputs)){
      if(!Array.isArray(spec))continue;
      const [kind,options]=spec;
      const meta=obj(options)?options:{};
      const choices=Array.isArray(kind)?kind:meta.options;
      const formats=obj(meta.formats)?Object.fromEntries(Object.entries(meta.formats).map(([id,list])=>
        [id,Array.isArray(list)?list.flatMap(x=>Array.isArray(x)&&typeof x[0]==='string'?[x[0]]:[]):[]])):undefined;
      const branches=kind==='COMFY_DYNAMICCOMBO_V3'&&Array.isArray(choices)?Object.fromEntries(choices.filter(obj).map(o=>{
        const inputs=obj(o.inputs)?o.inputs:{};
        return [String(o.key),[...Object.keys(obj(inputs.required)?inputs.required:{}),...Object.keys(obj(inputs.optional)?inputs.optional:{})]];
      })):undefined;
      const grow=kind==='COMFY_AUTOGROW_V3'&&obj(meta.template)?meta.template:undefined;
      const template=grow&&obj(grow.input)&&obj(grow.input.required)?Object.values(grow.input.required)[0]:undefined;
      const childType=Array.isArray(template)&&typeof template[0]==='string'?template[0]:undefined;
      fields[key]={formats,branches,...(grow?{children:strings(grow.names),childType}:{}),required:group==='required'&&grow?.min!==0,type:typeof kind==='string'?kind:'COMBO',
        ...(Array.isArray(choices)&&!media.test(key)&&!meta.image_upload&&!meta.video_upload&&choices.every(v=>typeof v==='string')?{choices:strings(choices)}:{}),
        ...(typeof meta.min==='number'?{min:meta.min}:{}),...(typeof meta.max==='number'?{max:meta.max}:{})};
    }
  }
  return {fields,outputs:Array.isArray(raw.output)?raw.output.map(v=>typeof v==='string'?v:'*'):undefined,sink:raw.output_node===true};
}
export async function scanEnvironment(get:(path:string)=>Promise<unknown>,classes:string[]):Promise<Environment>{
  const result:Environment={at:Date.now(),gpu:'',version:'',folders:[],nodes:Object.create(null),complete:false,notes:[]};
  const read=async(path:string)=>{
    try{return await get(path);}catch(e){result.notes.push(path+' · '+(e instanceof Error?e.message:'读取失败'));return undefined;}
  };
  const [stats,folders,all]=await Promise.all(['/system_stats','/models','/object_info'].map(read));
  if(obj(stats)){
    if(obj(stats.system)&&typeof stats.system.comfyui_version==='string')result.version=stats.system.comfyui_version;
    if(Array.isArray(stats.devices))result.gpu=stats.devices.filter(obj).map(d=>String(d.name||'GPU')+
      (typeof d.vram_total==='number'?' · '+(d.vram_total/2**30).toFixed(1)+' GiB':'')).join(' / ');
  }
  result.folders=strings(folders);
  if(obj(all)){
    for(const [name,raw] of Object.entries(all)){
      const value=schema(raw);
      if(value)result.nodes[name]=value;
    }
    result.complete=Object.keys(result.nodes).length>0&&Object.keys(result.nodes).length===Object.keys(all).length;
  }
  if(!result.complete){
    const pending=[...new Set(classes)].filter(k=>!result.nodes[k]&&k!=='.'&&k!=='..');
    await Promise.all(Array.from({length:Math.min(pending.length,4)},async()=>{
      while(pending.length){
        const name=pending.pop()!;
        const entry=await read('/object_info/'+encodeURIComponent(name));
        const value=obj(entry)&&schema(entry[name]);
        if(value)result.nodes[name]=value;
      }
    }));
  }
  if(result.folders.includes('loras')&&result.nodes.FeiHouEasyH3LoraStack){
    const loras=await read('/models/loras');
    if(Array.isArray(loras))result.loras=strings(loras);
  }
  if(!Object.keys(result.nodes).length)throw Error('未读取到节点定义，请检查地址、认证及端口权限。'+(result.notes[0]||''));
  return result;
}
export function applyEnvironment(workflow:Workflow,url:string):Workflow{
  if(!workflow.environments)return workflow;
  const {environments,...copy}=workflow;
  const id=environmentId(url);
  const bindings=environments[id];
  if(!id||!Array.isArray(bindings)||!bindings.length)return copy;
  const nodes=parseComfyVideoWorkflow(copy.workflowJson);
  let json=normalizeComfyVideoWorkflowJson(copy.workflowJson);
  for(const b of bindings){
    if(!b||typeof b.original!=='string'||typeof b.inputName!=='string')continue;
    const node=nodes[b.nodeId];
    if(node?.class_type===b.kind&&node.inputs[b.inputName]===b.original&&typeof b.value==='string'&&isModel(b.inputName,b.original))
      json=updateVideoWorkflowInput(json,b,b.value);
  }
  return {...copy,workflowJson:json};
}
export function diagnose(workflow:Workflow,env?:Environment,image=false){
  const issues:string[]=image?[]:validateVideoWorkflowPreset(workflow);
  const models:Array<ModelBinding&{choices:string[];suggestion?:string}>=[];
  let links=0,matched=0;
  try{
    const nodes=parseComfyVideoWorkflow(workflow.workflowJson);
    if(!image)issues.push(...inspectVideoWorkflowWarnings(workflow));
    const edges=new Map<string,string[]>();
    let output=false;
    for(const [id,node] of Object.entries(nodes)){
      const deps:string[]=[];
      edges.set(id,deps);
      const kind=node.class_type;
      const prefix='#'+id+' '+kind+' · ';
      const def=env&&Object.prototype.hasOwnProperty.call(env.nodes,kind)?env.nodes[kind]:undefined;
      if(env&&!def)issues.push(prefix+(env.complete?'未注册此节点，请检查插件或版本':'快照未覆盖此节点，请刷新'));
      if(def){
        matched++;
        output ||= def.sink;
        for(const [name,f] of Object.entries(def.fields))if(f.required&&!f.children?.some(child=>node.inputs[name+'.'+child]!=null)&&(!Object.prototype.hasOwnProperty.call(node.inputs,name)||node.inputs[name]==null))
          issues.push(prefix+'缺少必填项 '+name);
      }
      for(const [inputName,value] of Object.entries(node.inputs)){
        const [parent,child]=inputName.split('.');
        const group=def?.fields[parent];
        const dynamic=child&&group?.children;
        const f=def?.fields[inputName]||(dynamic&&dynamic.includes(child)&&group.childType?{...group,type:group.childType}:undefined);
        const where=prefix+inputName+' · ';
        if(dynamic&&!dynamic.includes(child))issues.push(where+'超出动态输入列表');
        if(f?.branches&&typeof value==='string'&&!Object.prototype.hasOwnProperty.call(f.branches,value))issues.push(where+'未找到对应动态选项');
        if(isVideoWorkflowConnection(value)&&Array.isArray(value)){
          links++;
          const from=String(value[0]),port=value[1];
          if(!Object.prototype.hasOwnProperty.call(nodes,from)){issues.push(where+'找不到上游节点 #'+from);continue;}
          deps.push(from);
          const out=env?.nodes[nodes[from].class_type]?.outputs;
          if(!Number.isInteger(port)||port<0||(out&&port>=out.length))issues.push(where+'上游输出端口无效 #'+from+'['+port+']');
          else if(f&&out&&!['COMFY_MATCHTYPE_V3','COMFY_AUTOGROW_V3'].includes(f.type)&&out[port]!=='COMFY_MATCHTYPE_V3'&&f.type!=='COMBO'&&f.type!=='*'&&out[port]!=='*'&&!out[port].split(',').some(t=>f.type.split(',').includes(t)))
            issues.push(where+'连线类型待核对 '+out[port]+' → '+f.type);
          continue;
        }
        if(!f){
          if(kind==='FeiHouEasyH3LoraStack'&&inputName==='+ 添加 LoRA')continue;
          if(kind==='FeiHouEasyH3LoraStack'&&/^lora_\d+$/.test(inputName)&&obj(value)){
            if(value.on!==false&&!value.bypass&&typeof value.lora==='string'&&env?.loras&&!env.loras.includes(value.lora))
              issues.push(where+'云端缺少已启用 LoRA '+value.lora);
            continue;
          }
          if(def&&Object.entries(def.fields).some(([name,field])=>{
            const selected=String(node.inputs[name]);
            const sub=inputName.startsWith(name+'.')?inputName.slice(name.length+1):'';
            return field.formats?.[selected]?.includes?.(inputName)||field.children?.includes(sub)||field.branches?.[selected]?.includes?.(sub);
          }))continue;
          if(def&&Object.keys(def.fields).length&&!Object.prototype.hasOwnProperty.call(def.fields,inputName))
            issues.push(where+'未在节点定义中找到，可能是动态输入或版本变化');
          continue;
        }
        if(typeof value==='string'&&f.choices&&isModel(inputName,value)){
          const base=(s:string)=>s.split(/[\\/]/).pop();
          const same=f.choices.filter(c=>base(c)===base(value));
          models.push({kind,nodeId:id,inputName,original:value,value,choices:f.choices,suggestion:same.length===1?same[0]:undefined});
        }
        if(typeof value==='string'&&f.choices&&!f.choices.includes(value))issues.push(where+'当前值不在可选列表中');
        if(['FLOAT','INT'].includes(f.type)){
          if(typeof value!=='number'||!Number.isFinite(value)||(f.type==='INT'&&!Number.isInteger(value)))issues.push(where+'需要 '+f.type);
          else if((f.min!=null&&value<f.min)||(f.max!=null&&value>f.max))issues.push(where+'超出范围 '+(f.min??'不限')+' ～ '+(f.max??'不限'));
        }
        if((f.type==='BOOLEAN'&&typeof value!=='boolean')||(f.type==='STRING'&&typeof value!=='string'))issues.push(where+'需要 '+f.type);
      }
    }
    // Topological elimination also handles disconnected subgraphs.
    const users=new Map<string,string[]>(),ready:string[]=[];
    for(const [id,deps] of edges){
      if(!deps.length)ready.push(id);
      for(const from of deps){if(!users.has(from))users.set(from,[]);users.get(from)!.push(id);}
    }
    for(const id of ready)for(const user of users.get(id)||[]){
      const deps=edges.get(user)!;
      deps.pop();
      if(!deps.length)ready.push(user);
    }
    if(ready.length<edges.size)issues.push('存在循环连线，请检查节点依赖');
    if(env&&matched===edges.size&&!output)issues.push('没有找到标记为输出的节点，请核对保存或预览节点');
  }catch(e){if(!issues.length)issues.push(e instanceof Error?e.message:'工作流读取失败');}
  return {issues,links,models,matched};
}
