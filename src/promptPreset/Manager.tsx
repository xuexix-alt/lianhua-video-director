import {useEffect,useRef,useState,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {ListFilter,X} from 'lucide-react';
import {active,library,registerReview,sanitize,saveLibrary,type Gate,type Library} from './runtime';
import {prepare,type Preview} from './pipeline';
import {defaultPreset,block,roles,tasks,extensionNames,type Block,type Preset,type Vars} from './model';
import {exportPreset,importLegacyPreset} from './importer';
import type {Project,TextApiConfig} from '../types';
import './manager.css';

const titles=['剧情分析','画面规划','画面改写','镜头规划','H3 交付','长视频','Seedance 交付','Wan 3.0 交付','HappyWan 交付'];
const hints=['只合并选定的历史消息，原始输入和协议保持独立。','仅整理自定义指导的行尾和边缘空白。','通过左侧项目选择器固定，重命名不改变关联。','仅对合法 JSON 做外部空白规范化。','仅记录本机任务、指纹和消息数量，无外部上传。','允许读取预设内嵌套变量，最多 8 层。','动态资料按数据角色注入，不覆盖输出协议。','识别 JSON 代码围栏，不执行工具。','仅作用于用户自建指导。支持文字、字符类和锚点，无重复量词。','只显示工具可用性。当前单次请求不授权工具。'];
const labels=['历史压缩','请求整理','固定预设','输出规范化','本地调试','嵌套变量','动态消息','输出预处理','正则绑定','工具绑定'];
const styleNames=['电影化执行','忠实改写','自然对白','文学叙述','自定义'];
import {styles} from './model';

function Shell({children,close}:{children:ReactNode;close:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=dialog.current!;el.showModal();return ()=>el.close();},[]);
  return createPortal(<dialog className="pp-window" ref={dialog} onCancel={e=>{e.preventDefault();close();}}>{children}</dialog>,document.body);
}
function Request({value:v}:{value:Preview}){
  const [copied,set]=useState('');
  return <div className="pp-result">
    <div className="pp-row"><strong>{titles[tasks.indexOf(v.task)]} · {v.messages.reduce((n,m)=>n+m.content.length,0)} 字符</strong>
      <button onClick={()=>void navigator.clipboard.writeText(JSON.stringify(v.requestBody??{messages:v.messages.map(({role,content})=>({role,content})),...v.parameters},null,2)).then(()=>set('已复制')).catch(()=>set('请手动复制'))}>{copied||(v.requestBody?'复制最终请求':'复制模拟请求')}</button></div>
    <small>{v.presetVersion} / {v.fingerprint} · 已隐藏连接信息和图片数据</small>
    {v.requestBody!=null&&<details><summary>实际请求体 · 已脱敏</summary><pre>{JSON.stringify(v.requestBody,null,2)}</pre></details>}
    {v.warnings.map((w,i)=><p key={i}>{w}</p>)}
    <details><summary>参数和工具 · {String(v.parameters.model||'当前模型')}</summary><pre>{JSON.stringify({parameters:v.parameters,tools:v.bindings,changes:v.changes},null,2)}</pre></details>
    <details><summary>变量 · 来源与覆盖</summary>{Object.entries(v.origins).map(([k,o])=><pre key={k}>{k} · {o.scope}{o.overridden?' · 覆盖前值':''}　{JSON.stringify(v.resolvedVariables[k])}</pre>)}</details>
    <details><summary>模块执行记录</summary>{v.orderedBlocks.map((b,i)=><div key={i}>{b.name} · {b.skippedReason||'已注入'} · {b.role}</div>)}</details>
    {v.messages.map((m,i)=><article key={i}><strong>{i+1}　{m.sourceBlockName}</strong><small>　{m.role}</small><pre>{m.content}</pre></article>)}
  </div>;
}
type Props={project:Project;config:TextApiConfig};
export default function Manager(props:Props){
  const [open,set]=useState(false);
  const [queue,put]=useState<Gate[]>([]);
  const gates=useRef(new Set<Gate>());
  useEffect(()=>{
    const pending=gates.current;
    const off=registerReview(g=>{
      const abort=()=>{pending.delete(g);g.resolve(false);put(q=>q.filter(x=>x!==g));};
      pending.add(g);put(q=>[...q,g]);g.signal?.addEventListener('abort',abort,{once:true});
      const resolve=g.resolve;
      g.resolve=ok=>{g.signal?.removeEventListener('abort',abort);pending.delete(g);resolve(ok);};
    });
    return ()=>{off();pending.forEach(g=>g.resolve(false));pending.clear();};
  },[]);
  const done=(ok:boolean)=>{queue[0].resolve(ok);put(q=>q.slice(1));};
  return <>
    <button className="studio-tool" title="提示词预设" aria-label="提示词预设" onClick={()=>set(true)}><ListFilter size={17}/></button>
    {open&&<Editor {...props} close={()=>set(false)}/>}
    {queue.length>0&&<Shell close={()=>done(false)}><header><strong>发送前核对 · {queue.length} 个待确认</strong>
      <button onClick={()=>done(false)}>取消请求</button><button className="pp-main" onClick={()=>done(true)}>确认发送</button></header>
      <Request key={queue[0].preview.fingerprint} value={queue[0].preview}/></Shell>}
  </>;
}
function JsonField({label,value,change,disabled}:{label:string;value:unknown;change:(value:any)=>void;disabled?:boolean}){
  const [raw,set]=useState(()=>JSON.stringify(value,null,2));
  const last=useRef(value);
  useEffect(()=>{if(last.current!==value){last.current=value;set(JSON.stringify(value,null,2));}},[value]);
  return <label>{label}<textarea rows={5} disabled={disabled} value={raw} onChange={e=>{
    set(e.target.value);
    try{const v=JSON.parse(e.target.value);if(!v||typeof v!=='object'||Array.isArray(v))throw Error();last.current=v;change(v);e.target.setCustomValidity('');}
    catch{e.target.setCustomValidity('请填写有效 JSON 对象');}
  }}/></label>;
}
function Editor({project,config,close}:Props&{close:()=>void}){
  const [lib,update]=useState(library);
  const pid=project.id,chapter=JSON.stringify([pid,project.activeChapterId||'']);
  const [id,pick]=useState(()=>active(lib,pid).id);
  const [idx,select]=useState(()=>{
    const initial=active(lib,pid);
    return initial.sourceFormat==='deepseek-v4.1f-1_1'?Math.max(0,initial.prompt_order[0].order.findIndex(o=>o.identifier==='init')):0;
  });
  const [legacy,showLegacy]=useState(false);
  const [group,choose]=useState(0);
  const [tab,go]=useState(0);
  const [task,switchTask]=useState(0);
  const [sample,write]=useState('');
  const [msg,report]=useState('');
  const [append,activate]=useState(false);
  const [dirty,mark]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const presets=[defaultPreset(),...lib.presets];
  const p=presets.find(x=>x.id===id)||presets[0];
  const builtin=p.id==='builtin';
  const order=p.prompt_order[group]||p.prompt_order[0];
  const item=order.order[idx],b=p.prompts.find(x=>x.identifier===item?.identifier);
  const locked=builtin||b?.readOnly||b?.forbid_overrides;
  const sp=p.extensions.SPreset;
  const change=(patch:Partial<Library>)=>{update({...lib,...patch});mark(true);report('未保存');};
  const edit=(patch:Partial<Preset>)=>{if(!builtin)change({presets:lib.presets.map(x=>x.id===p.id?{...x,...patch}:x)});};
  const field=(patch:Partial<Block>)=>{if(!locked)edit({prompts:p.prompts.map(x=>x===b?{...x,...patch}:x)});};
  const extension=(key:typeof extensionNames[number],patch:Vars)=>edit({extensions:{...p.extensions,SPreset:{...sp,[key]:{...sp[key],...patch}}}});
  const reorder=(from:number,to:number)=>{
    if(builtin||from<0||to<0||to>=order.order.length||from>=order.order.length)return;
    const next=[...order.order];next.splice(to,0,...next.splice(from,1));
    edit({prompt_order:p.prompt_order.map(x=>x===order?{...x,order:next}:x)});select(to);
  };
  const adapted=p.sourceFormat==='deepseek-v4.1f-1_1';
  const focus=(key:string,src?:Preset)=>{
    pick(key);showLegacy(false);
    const target=src||presets.find(v=>v.id===key);
    select(target?.sourceFormat==='deepseek-v4.1f-1_1'?Math.max(0,target.prompt_order[0].order.findIndex(o=>o.identifier==='init')):0);
    choose(0);go(0);
  };
  const add=(src:Preset,name:string)=>{
    const copy={...structuredClone(src),id:crypto.randomUUID(),name};
    change({presets:[...lib.presets,copy]});focus(copy.id,copy);
  };
  const drop=()=>{
    if(!confirm('删除此预设？固定到该预设的项目将跟随默认。'))return;
    change({presets:lib.presets.filter(x=>x!==p),defaultId:lib.defaultId===id?'builtin':lib.defaultId,
      pins:Object.fromEntries(Object.entries(lib.pins).filter(([,v])=>v!==id))});focus('builtin');
  };
  const download=()=>{
    try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([exportPreset(p)],{type:'application/json'}));a.download=p.name+'.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000);}
    catch(e){report(String(e));}
  };
  const save=()=>{
    try{
      for(const el of root.current?.querySelectorAll('textarea')||[])if(!el.reportValidity())return;
      saveLibrary(lib);report('已保存 · 本项目使用 '+active(lib,pid).name);mark(false);
    }catch(e){report(String(e));}
  };
  const leave=()=>{if(!dirty||confirm('放弃尚未保存的修改？'))close();};
  const preview=()=>{
    try{return <Request value={sanitize(prepare({preset:p,characterId:order.character_id,task:tasks[task],matureContentEnabled:!!project.storyAnalysisNsfwEnabled,
      h3Mode:task===4?'ref2va':undefined,finalFormat:task===4,descriptionLanguage:'zh',system:['此处由业务调用方提供实际输出协议。'],user:sample,
      hasReferences:/<Picture /.test(sample),hasDialogue:sample.includes('<d>'),provider:{provider:config.provider,model:config.model,temperature:config.temperature,max_tokens:config.maxTokens},
      scopes:{project:{...lib.variables[pid],projectName:project.name},chapter:lib.variables[chapter],request:{characterCount:sample.length}}}),config.apiKey)}/>;}
    catch(e){return <p>{String(e)}</p>;}
  };
  return <Shell close={leave}><header><strong>提示词预设</strong><small role="status">{msg}</small><button onClick={save} className="pp-main">保存设置</button><button aria-label="关闭预设" onClick={leave}><X size={16}/></button></header>
    <div className="pp-layout" ref={root}><aside>
      <small>预设库 · 本机</small>
      <select aria-label="选择预设" value={id} onChange={e=>focus(e.target.value)}>{presets.map(x=><option key={x.id} value={x.id}>{x.name}{x.id===lib.defaultId?' ★':''}</option>)}</select>
      <div className="pp-row"><button onClick={()=>add(defaultPreset(),'新导演预设')}>新建</button><button onClick={()=>add(p,p.name+' 副本')}>复制</button><button disabled={builtin} onClick={drop}>删除</button></div>
      <label>名称<input disabled={builtin} value={p.name} onChange={e=>edit({name:e.target.value})}/></label>
      <small>版本 {p.presetVersion} · {builtin?'内置只读，复制后编辑':'自定义'}</small>
      <button onClick={()=>change({defaultId:p.id})}>设为默认</button>
      <label>{project.name} · 固定预设<select value={lib.pins[pid]||''} onChange={e=>change({pins:{...lib.pins,[pid]:e.target.value}})}>
        <option value="">跟随默认</option>{presets.map(x=><option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label><input type="checkbox" checked={!!lib.preview[pid]} onChange={e=>change({preview:{...lib.preview,[pid]:e.target.checked}})}/>发送前预览并确认</label>
      <small>仅限接入的导演请求。每次发送前展示实际内容，取消则不发送。</small>
      <label><input type="checkbox" checked={append} onChange={e=>activate(e.target.checked)}/>导入时追加未排序模块</label>
      <div className="pp-row"><label className="pp-file">导入 JSON<input type="file" hidden accept=".json" onChange={async e=>{
        const file=e.target.files?.[0];e.target.value='';if(!file)return;
        try{const result=importLegacyPreset(JSON.parse(await file.text()),append);add(result.preset,result.preset.name);report(result.warnings.join(' '));}
        catch(err){report(String(err));}
      }}/></label><button onClick={download}>导出</button></div>
      <button onClick={()=>{change({defaultId:'builtin',pins:{...lib.pins,[pid]:''}});focus('builtin');}}>恢复内置默认</button>
      <small>成熟题材 · {project.storyAnalysisNsfwEnabled?'开启':'关闭'}。跟随剧情解析的项目设置，仅影响题材指导。</small>
    </aside><main key={id}><nav>{['模块顺序','变量与风格','封装与参数','试组装'].map((n,i)=><button key={i} aria-pressed={tab===i} onClick={()=>go(i)}>{n}</button>)}</nav>
      {tab===0&&<div className="pp-grid"><section>
        {p.prompt_order.length>1&&<select value={group} onChange={e=>{choose(+e.target.value);select(0);}}>{p.prompt_order.map((o,i)=><option key={i} value={i}>{o.character_id}</option>)}</select>}
        {adapted&&<label><input type="checkbox" checked={legacy} onChange={e=>{
          showLegacy(e.target.checked);
          if(!e.target.checked&&b?.source==='imported')select(order.order.findIndex(o=>o.identifier==='init'));
        }}/>显示原预设 35 项</label>}
        {order.order.map((o,i)=>{
          const a=p.prompts.find(v=>v.identifier===o.identifier);
          if(adapted&&!legacy&&a?.source==='imported')return null;
          return <button key={i} aria-pressed={i===idx} draggable={!builtin} onDragStart={e=>e.dataTransfer.setData('text/plain',String(i))} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();reorder(+e.dataTransfer.getData('text/plain'),i);}} onClick={()=>select(i)}>
            {o.enabled&&a?.enabled?'●':'○'}　{a?.name||o.identifier}</button>;
        })}
        <button disabled={builtin} onClick={()=>{const a=block(crypto.randomUUID(),'自定义指导');edit({prompts:[...p.prompts,a],prompt_order:p.prompt_order.map(x=>x===order?{...x,order:[...x.order,{identifier:a.identifier,enabled:true}]}:x)});select(order.order.length);}}>＋ 添加模块</button>
      </section>
      {b?<section key={b.identifier}><strong>{b.name}</strong><small>{b.description||b.identifier} · {b.source} {b.readOnly?'只读':''} {b.forbid_overrides?'禁止覆盖':''}</small>
        <div className="pp-row"><button disabled={builtin||idx===0||(adapted&&!legacy&&p.prompts.find(a=>a.identifier===order.order[idx-1]?.identifier)?.source==='imported')} onClick={()=>reorder(idx,idx-1)}>上移</button><button disabled={builtin||idx===order.order.length-1} onClick={()=>reorder(idx,idx+1)}>下移</button>
        <label><input type="checkbox" checked={item.enabled} disabled={locked} onChange={e=>edit({prompt_order:p.prompt_order.map(x=>x===order?{...x,order:x.order.map(o=>o===item?{...o,enabled:e.target.checked}:o)}:x)})}/>本组启用</label></div>
        <fieldset disabled={locked}><label><input type="checkbox" checked={b.enabled} onChange={e=>field({enabled:e.target.checked})}/>模块启用</label>
        <label>名称<input value={b.name} onChange={e=>field({name:e.target.value})}/></label>
        <label>角色<select value={b.role} onChange={e=>field({role:e.target.value as Block['role']})}>{roles.map(r=><option key={r}>{r}</option>)}</select></label>
        <label>内容 · 内置规则按任务自动加载<textarea rows={5} value={b.content} onChange={e=>field({content:e.target.value})} placeholder="可补充指导或使用 {{getvar::变量名}}"/></label>
        <label>注入位置<select value={b.injection_position} onChange={e=>field({injection_position:+e.target.value})}><option value="0">历史前</option><option value="1">历史指定深度</option><option value="2">历史后</option></select></label>
        <div className="pp-row">{(['injection_depth','injection_order'] as const).map((k,i)=><label key={k}>{i?'优先顺序':'历史深度'}<input type="number" min="0" value={b[k]} onChange={e=>field({[k]:+e.target.value})}/></label>)}</div>
        <small>触发任务 · 不选则跟随全部任务</small>
        <div className="pp-choices">{tasks.map((t,i)=><label key={t}><input type="checkbox" checked={b.injection_trigger.includes(t)} onChange={e=>field({injection_trigger:e.target.checked?[...b.injection_trigger,t]:b.injection_trigger.filter(v=>v!==t)})}/>{titles[i]}</label>)}</div>
        <label>主题范围<select value={b.group||''} onChange={e=>field({group:e.target.value})}><option value="">通用</option><option value="mature">仅成熟题材开启时</option>{b.group&&b.group!=='mature'&&<option>{b.group}</option>}</select></label>
        <JsonField label="声明式条件" value={b.condition||{type:'always'}} change={condition=>field({condition})}/></fieldset>
        <small>拖动决定同位置、同优先顺序的先后。调用方协议和原始输入始终保留。</small></section>:<p>缺少模块定义</p>}</div>}
      {tab===1&&<section><label>文风<select disabled={builtin} value={p.style} onChange={e=>edit({style:e.target.value})}>{Object.keys(styles).map((x,i)=><option key={x} value={x}>{styleNames[i]}</option>)}</select></label>
        {p.style==='custom-style'&&<textarea disabled={builtin} value={p.customStyle} onChange={e=>edit({customStyle:e.target.value})}/>}
        <label><input type="checkbox" disabled={builtin} checked={p.useMatureStyle} onChange={e=>edit({useMatureStyle:e.target.checked})}/>项目允许时使用成熟题材文风</label>
        <textarea disabled={builtin} value={p.matureStyle} onChange={e=>edit({matureStyle:e.target.value})}/>
        {adapted&&<fieldset><legend>本项目人物槽位</legend>
          <small>留空时只用本次业务资料。说话人仅在有对白时加入。</small>
          {[['viewpoint','主视角人物'],['leadCharacter','主要角色'],['primarySpeaker','主视角说话人']].map(([k,title])=>
            <label key={k}>{title}<input value={String(lib.variables[pid]?.[k]??'')} onChange={e=>change({variables:{...lib.variables,[pid]:{...lib.variables[pid],[k]:e.target.value}}})}/></label>)}
        </fieldset>}
        <JsonField label="预设变量" value={p.variables} disabled={builtin} change={variables=>edit({variables})}/>
        {[[pid,'项目变量'],[chapter,'章节变量']].map(([k,label])=><JsonField key={k} label={label} value={lib.variables[k]||{}} change={v=>change({variables:{...lib.variables,[k]:v}})}/>)}
        <small>请求变量和运行时值见试组装。项目或章节可设置 historyMessages 数组，每项填写 role、content 和可选的 mature 标记。不要填写密钥或连接地址。</small></section>}
      {tab===2&&<section><p>默认继承接口参数。仅支持将 max_tokens 调低，模式设为 override。其他参数保持原值。</p>
        <JsonField disabled={builtin} label="参数" value={p.parameters} change={parameters=>edit({parameters})}/>
        {extensionNames.map((k,i)=><details key={k}><summary>{labels[i]} · {k}</summary>
          <small>{hints[i]}</small>
          {k!=='FixedPresetName'&&<fieldset disabled={builtin}>
            <label><input type="checkbox" checked={k==='LogUpload'?!!sp[k].local:sp[k].enabled} onChange={e=>extension(k,{[k==='LogUpload'?'local':'enabled']:e.target.checked})}/>启用{labels[i]}</label>
            {k==='RegexBinding'&&Array.isArray(sp[k].regexes)&&<button onClick={()=>extension(k,{regexes:[...(sp[k].regexes as unknown[]),{scriptName:'自定义规则',findRegex:'',replaceString:'',placement:'guidance',disabled:false}]})}>＋ 添加正则</button>}
            {k==='MessageInjections'&&Array.isArray(sp[k].items)&&<button onClick={()=>extension(k,{items:[...(sp[k].items as unknown[]),{content:'',role:'user',enabled:true,injection_position:2,injection_order:100}]})}>＋ 添加资料消息</button>}
            <JsonField key={String(sp[k].enabled)+String(sp[k].local)+String((sp[k].items as unknown[])?.length)+String((sp[k].regexes as unknown[])?.length)} label="详细配置" value={sp[k]} change={v=>edit({extensions:{...p.extensions,SPreset:{...sp,[k]:v}}})}/>
          </fieldset>}
        </details>)}</section>}
      {tab===3&&<section><label>模拟任务 · 实际协议以发送前预览为准<select value={task} onChange={e=>switchTask(+e.target.value)}>{titles.map((s,i)=><option value={i} key={i}>{s}</option>)}</select></label>
        <textarea placeholder="输入测试素材，不会发送" value={sample} onChange={e=>write(e.target.value)}/>{preview()}</section>}
    </main></div></Shell>;
}
