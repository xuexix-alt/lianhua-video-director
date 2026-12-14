import type {DirectorInstructionOptions} from '../directorInstructions';

export const tasks=['story-analysis','visual-planning','visual-rewrite','shot-planning','h3-delivery','long-video','seedance-delivery','wan3-delivery','happywan-delivery'] as const;
export const roles=['system','developer','user','assistant'] as const;
export type Role=typeof roles[number];
export type Condition={type:string;value?:string;key?:string;equals?:unknown;conditions?:Condition[];condition?:Condition};
export type Block={
  identifier:string;name:string;enabled:boolean;role:Role;content:string;
  injection_position:number;injection_depth:number;injection_order:number;injection_trigger:string[];
  system_prompt:boolean;marker:boolean;forbid_overrides:boolean;readOnly:boolean;
  group?:string;condition?:Condition;taskTypes?:string[];tags?:string[];source:'builtin'|'user'|'imported';description?:string;
};
export type Order={character_id:string|number;order:{identifier:string;enabled:boolean}[]};
export type Vars=Record<string,unknown>;
export type Scope='preset'|'project'|'chapter'|'request'|'runtime';
export type Extension={enabled:boolean;[key:string]:unknown};
export const extensionNames=['ChatSquash','FinalRequestProcessing','FixedPresetName','ForcedPostProcessing','LogUpload','MacroNest','MessageInjections','OutputPreprocessing','RegexBinding','ToolBindings'] as const;
export type Extensions=Record<typeof extensionNames[number],Extension>;
export type Preset={
  schemaVersion:1;presetVersion:string;id:string;name:string;sourceFormat:string;
  prompts:Block[];prompt_order:Order[];extensions:{SPreset:Extensions};
  variables:Vars;parameters:Vars;style:string;customStyle:string;matureStyle:string;useMatureStyle:boolean;
  rawMetadata?:Vars;warnings?:string[];
};
export type Input=DirectorInstructionOptions & {
  preset?:Preset;characterId?:string|number;matureContentEnabled:boolean;
  system:string[];user:string;scopes?:Partial<Record<Scope,Vars>>;history?:{role:Role;content:string}[];
  hasDialogue?:boolean;hasReferences?:boolean;trigger?:string;provider?:Vars;authorizedTools?:string[];
};
export const styles:Record<string,string>={
  'cinematic-executable':'以可见动作、空间关系和可执行的变化表达画面。',
  'faithful-adaptation':'忠实转写已有事实，保留顺序，不添加动作与心理。',
  'dialogue-natural':'保留原话、说话人和人物口吻，区分停顿与动作。',
  'literary-narrative':'在叙述部分使用文学化语言，交付镜头仍保持可执行。',
  'custom-style':''
};
export function block(identifier:string,name:string,content='',role:Role='system'):Block{
  return {identifier,name,enabled:true,role,content,injection_position:0,injection_depth:0,injection_order:100,
    injection_trigger:[],system_prompt:role==='system',marker:false,forbid_overrides:false,readOnly:false,source:'user'};
}
export function defaultPreset():Preset{
  const names={init:'变量初始化',director:'导演总纲',style:'影视执行文风',quality:'交付质量',mature:'成熟题材指导',official:'官方模型规范',
    task:'专项任务',example:'教学范例',characters:'人物资料',world:'场景与道具',history:'前镜与历史',speaker:'说话人',refs:'参考资产',contract:'调用方协议',input:'本次输入'};
  const prompts=Object.entries(names).map(([id,name])=>{
    const data=['characters','world','history','speaker','refs','input'].includes(id);
    const b=block(id,name,data&&id!=='input'?'{{getvar::'+id+'::}}':'',data?'user':'system');
    b.source='builtin';
    if(['input','contract'].includes(id))b.readOnly=b.forbid_overrides=true;
    if(id==='quality')b.content='按当前任务交付，保留锁定的事实、对白、镜头时序和输出结构。';
    if(id==='mature')b.content='依据明确的人物年龄与原文关系处理成熟题材。保留非露骨的情绪与互动，不推断年龄或补写私密资料。';
    if(id==='mature')b.condition={type:'mature-content-enabled'};
    if(id==='speaker')b.condition={type:'has-dialogue'};
    if(id==='refs')b.condition={type:'has-reference-assets'};
    return b;
  });
  const SPreset=Object.fromEntries(extensionNames.map(k=>[k,{enabled:false}])) as Extensions;
  Object.assign(SPreset.ChatSquash,{role:'user',user_prefix:'用户 ',char_prefix:'助手 ',squashed_separator_string:'\n'});
  Object.assign(SPreset.OutputPreprocessing,{consumeToolCalls:false,toolCallFormatter:'none'});
  Object.assign(SPreset.ForcedPostProcessing,{mode:'json'});
  Object.assign(SPreset.FixedPresetName,{name:'lianhua-director-adapted'});
  Object.assign(SPreset.LogUpload,{local:false,url:''});
  SPreset.RegexBinding.regexes=[];SPreset.MessageInjections.items=[];SPreset.ToolBindings.tools=[];
  return {schemaVersion:1,presetVersion:'1.0.0',id:'builtin',name:'莲华导演 · 标准',prompts,sourceFormat:'lianhua',
    prompt_order:[{character_id:'default',order:prompts.map(b=>({identifier:b.identifier,enabled:true}))}],
    variables:{},parameters:{mode:'inherit_provider'},style:'cinematic-executable',customStyle:'',useMatureStyle:false,matureStyle:'',extensions:{SPreset}};
}
export function validatePreset(p:Preset,prior?:Preset){
  const fail=(s:string):never=>{throw Error('预设校验失败 · '+s);};
  if(p?.schemaVersion!==1||!p.name?.trim()||!p.id||!p.presetVersion||!Array.isArray(p.prompts)||!p.prompt_order?.length)fail('名称、版本或顺序缺失');
  if(!Object.prototype.hasOwnProperty.call(styles,p.style)||!p.variables||!p.parameters||typeof p.customStyle!=='string'||typeof p.matureStyle!=='string')fail('风格或变量无效');
  for(const name of extensionNames)if(typeof p.extensions?.SPreset?.[name]?.enabled!=='boolean')fail(name);
  if(typeof p.useMatureStyle!=='boolean'||Array.isArray(p.variables)||typeof p.variables!=='object'||typeof p.parameters!=='object')fail('变量或参数类型');
  const sp=p.extensions.SPreset;
  if(!Array.isArray(sp.MessageInjections.items)||!Array.isArray(sp.RegexBinding.regexes)||!Array.isArray(sp.ToolBindings.tools))fail('扩展条目应为数组');
  for(const item of sp.MessageInjections.items as unknown[]){
    const entry=item as Partial<Block>;
    if(!entry||typeof entry.content!=='string'||!entry.role||!roles.includes(entry.role)||
        entry.injection_trigger!==undefined&&!Array.isArray(entry.injection_trigger))fail('动态消息无效');
  }
  const seen=new Set<string>();
  for(const b of p.prompts){
    if(typeof b.identifier!=='string'||!b.identifier||seen.has(b.identifier)||!roles.includes(b.role)||typeof b.content!=='string'||typeof b.name!=='string'||typeof b.enabled!=='boolean'
      ||![0,1,2].includes(b.injection_position)||![b.injection_order,b.injection_depth].every(Number.isSafeInteger)||b.injection_depth<0||
      !Array.isArray(b.injection_trigger)||b.taskTypes&&!Array.isArray(b.taskTypes))fail('模块 '+b.identifier);
    seen.add(b.identifier);
  }
  for(const o of p.prompt_order)if(!Array.isArray(o.order)||o.order.some(i=>typeof i.identifier!=='string'||typeof i.enabled!=='boolean'))fail('排序格式');
  for(const b of prior?.prompts||[])if((b.readOnly||b.forbid_overrides)&&JSON.stringify(b)!==JSON.stringify(p.prompts.find(x=>x.identifier===b.identifier)))fail('受保护模块 '+b.name);
  return p;
}

