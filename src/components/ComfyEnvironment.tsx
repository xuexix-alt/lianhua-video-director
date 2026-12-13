import {useEffect,useMemo,useRef,useState} from 'react';
import {applyEnvironment,diagnose,environmentId,scanEnvironment,type Connection,type Environment,type ModelBinding} from '../comfyEnvironment';
import type {ComfyVideoWorkflowPreset as Workflow} from '../videoGenerationTypes';
import {parseComfyVideoWorkflow} from '../comfyuiVideo';


type Profile={name:string;url:string;path:string};
const profileKey='lh-comfy-profiles-v1';
const sessionKeys=new Map<string,string>();
export const clearEnvironmentSessionKeys=()=>sessionKeys.clear();
function profiles():Profile[]{
  try{
    const rows=JSON.parse(localStorage.getItem(profileKey)||'[]');
    return Array.isArray(rows)?rows.filter(p=>p&&p.url&&environmentId(p.url)===p.url&&typeof p.name==='string'&&typeof p.path==='string'):[];
  }catch{return [];}
}
export function EnvironmentPicker({config,change}:{config:Connection;change:(v:Connection)=>void}){
  const [items,setItems]=useState(profiles);
  const url=environmentId(config.baseUrl);
  const selected=items.find(p=>p.url===url);
  const [name,setName]=useState('');
  const [notice,setNotice]=useState('');
  useEffect(()=>{setName('');},[url]);
  function save(remove=false){
    const rows=items.filter(p=>p.url!==url);
    if(!remove){
      const path=config.promptPath||'/prompt';
      if(!url||!/^\/(?!\/)[\w./-]+$/.test(path)){setNotice('请使用不含密钥和查询参数的 HTTP(S) 地址与相对提交路径。');return;}
      rows.push({url,path,name:name.trim()||selected?.name||new URL(url).host});
    }
    try{
      localStorage.setItem(profileKey,JSON.stringify(rows));
      if(remove)sessionKeys.delete(url);else sessionKeys.set(url,config.apiKey);
      setItems(rows);setName('');setNotice(remove?'已移除快捷入口，保留当前连接和工作流。':'已保存地址，密钥仅在本次会话中切换复用。');
    }catch{setNotice('本机存储不可用，未保存。');}
  }
  return <div className="ce-wrap">
    <div className="ce-line">
      <select aria-label="切换计算环境" value={selected?.url||''} onChange={e=>{
        if(selected)sessionKeys.set(selected.url,config.apiKey);
        const item=items.find(p=>p.url===e.target.value);
        change({baseUrl:item?.url||'',apiKey:item?sessionKeys.get(item.url)||'':'',promptPath:item?.path||'/prompt'});
        setName('');setNotice(item?'已切换连接，请核对密钥后检查工作流。':'填写下方地址和密钥，再保存环境。');
      }}>
        <option value="">新环境 / 手动连接</option>
        {items.map(p=><option key={p.url} value={p.url}>{p.name} · {new URL(p.url).host}</option>)}
      </select>
      <input aria-label="计算环境名称" placeholder={selected?.name||'环境名称，如云端 48G'} value={name} onChange={e=>setName(e.target.value)}/>
      <button type="button" className="btn small" onClick={()=>save()}>保存环境</button>
      {selected&&<button type="button" className="btn small ghost" onClick={()=>save(true)}>移除入口</button>}
    </div>
    <small>{notice||'仅保存地址与路径。工作流库 → 环境检查，可读取节点和模型，无需提交任务。'}</small>
  </div>;
}

async function cache(url:string,value?:Environment):Promise<Environment|undefined>{
  return new Promise((resolve,reject)=>{
    const db=indexedDB.open('lh-comfy-environments',1);
    db.onupgradeneeded=()=>db.result.createObjectStore('schemas');
    db.onerror=()=>reject(db.error);
    db.onsuccess=()=>{
      const tx=db.result.transaction('schemas',value?'readwrite':'readonly');
      const store=tx.objectStore('schemas');
      const req=value?store.put(value,url):store.get(url);
      tx.oncomplete=()=>{db.result.close();resolve(value||req.result);};
      tx.onabort=()=>{db.result.close();reject(tx.error);};
    };
  });
}
export function reader(config:Connection,signal:AbortSignal){
  const base=environmentId(config.baseUrl);
  return async(path:string)=>{
    if(signal.aborted||!base)throw Error('检查已取消');
    const url=base+path;
    const bridge=window.lianhuaDesktop;
    const headers:Record<string,string>=config.apiKey.trim()?{Authorization:'Bearer '+config.apiKey.trim()}:{};
    const requestId='comfy-scan-'+Math.random().toString(36).slice(2);
    const controller=new AbortController();
    const stop=()=>{controller.abort();void bridge?.cancelVideoRequest?.(requestId).catch(()=>{});};
    signal.addEventListener('abort',stop,{once:true});
    const timer=setTimeout(stop,25000);
    try{
      const response=bridge?.videoRequest?await bridge.videoRequest({requestId,url,headers,method:'GET'})
        :await fetch(url,{headers,signal:controller.signal,redirect:'error'}).then(async r=>({status:r.status,body:await r.text()}));
      if(response.status!==200)throw Error('HTTP '+response.status);
      try{return JSON.parse(response.body);}catch{throw Error('响应不是 JSON，请检查登录或代理');}
    }catch(error){
      throw Error(error instanceof Error&&/^(HTTP \d+$|响应不是 JSON)/.test(error.message)?error.message:'无法读取，请核对网络和权限');
    }finally{clearTimeout(timer);signal.removeEventListener('abort',stop);}
  };
}
export function EnvironmentCheck({config,draft,patch,image=false}:{image?:boolean;config:Connection;draft:Workflow;patch:(p:Partial<Workflow>)=>void}){
  const url=environmentId(config.baseUrl);
  const [env,setEnv]=useState<Environment>();
  const [busy,setBusy]=useState(false);
  const [live,setLive]=useState(false);
  const [message,setMessage]=useState('');
  const [filter,setFilter]=useState('');
  const serial=useRef(0);
  const current=useRef<AbortController>();
  useEffect(()=>{
    const ticket=++serial.current;
    setEnv(undefined);setBusy(false);setLive(false);setMessage('');
    if(url)void cache(url).then(value=>{if(ticket===serial.current)setEnv(value);}).catch(()=>{});
    return ()=>{serial.current++;current.current?.abort();};
  },[url,config.apiKey]);
  async function scan(){
    const ticket=++serial.current;
    const controller=new AbortController();
    current.current=controller;
    setBusy(true);setLive(false);setMessage('');
    try{
      const classes=Object.values(parseComfyVideoWorkflow(draft.workflowJson)).map(n=>n.class_type);
      const snapshot=await scanEnvironment(reader(config,controller.signal),classes);
      if(serial.current!==ticket)return;
      setEnv(snapshot);setLive(true);
      try{await cache(url,snapshot);}catch{if(serial.current===ticket)setMessage('本次读取成功，但无法保存离线快照。');}
    }catch(e){if(serial.current===ticket)setMessage(e instanceof Error?e.message:'读取失败');}
    finally{if(serial.current===ticket)setBusy(false);}
  }
  const bindings=draft.environments?.[url]||[];
  const original=useMemo(()=>diagnose(draft,env,image),[draft,env,image]);
  const report=useMemo(()=>{
    if(!bindings.length)return original;
    try{return diagnose(applyEnvironment(draft,url),env);}
    catch{return {...original,issues:['适配无法应用，请清除旧映射后重新匹配。',...original.issues]};}
  },[draft,env,url,original]);
  const fields=original.models.map(m=>{
    const saved=bindings.find(b=>b.nodeId===m.nodeId&&b.inputName===m.inputName&&b.original===m.original&&b.kind===m.kind);
    return {...m,value:saved?.value??m.original};
  });
  const suggestions=fields.filter(m=>m.value===m.original&&!m.choices.includes(m.original)&&m.suggestion);
  function update(changes:ModelBinding[]){
    const next=bindings.filter(b=>!changes.some(c=>c.nodeId===b.nodeId&&c.inputName===b.inputName));
    for(const {nodeId,inputName,kind,original,value} of changes)if(original!==value)next.push({nodeId,inputName,kind,original,value});
    patch({environments:{...draft.environments,[url]:next}});
  }
  const list=fields.filter(m=>(m.kind+' '+m.nodeId+' '+m.value).toLowerCase().includes(filter.toLowerCase()));
  return <div className="ce-wrap">
    <div className="ce-line"><strong>{url||'请先设置 ComfyUI 地址'}</strong>
      <button className="btn primary small" type="button" disabled={!url||busy} onClick={scan}>{busy?'正在读取…':env?'刷新环境':'检查兼容性'}</button>
      {busy&&<button type="button" className="btn small" onClick={()=>{serial.current++;current.current?.abort();setBusy(false);}}>取消</button>}
    </div>
    <small>仅 GET 读取环境，不上传素材、不排队。检查模板与当前映射，实际生成仍受节点自定义校验和显存限制。</small>
    {message&&<div role="alert" className="vwm-info">{message}</div>}
    {env&&<div className="ce-stats">
      <b>{live?'本次读取':'离线快照'} · {new Date(env.at).toLocaleString()}</b>
      <span>{env.gpu||'设备信息不可用'} {env.version&&' · v'+env.version}</span>
      <span>{Object.keys(env.nodes).length} 种节点 · {env.folders.length} 个模型目录 · {env.complete?'全量节点表':'部分节点'}</span>
      {!!env.notes.length&&<details><summary>部分接口不可用</summary>{env.notes.slice(0,8).map(n=><div key={n}>{n}</div>)}</details>}
    </div>}
    <strong>{env?'环境匹配 '+report.matched+' 个节点':'仅本地结构检查'} · {report.links} 条连线 · {report.issues.length} 项提示</strong>
    {!!report.issues.length&&<ul className="ce-issues">{report.issues.map((s,i)=><li key={i}>{s}</li>)}</ul>}
    {env&&image&&fields.map(m=><small key={m.nodeId+m.inputName}>#{m.nodeId} · {m.original} · {m.choices.includes(m.original)?'已列出':'未找到'+(m.suggestion?'，同名候选 '+m.suggestion:'')}</small>)}
    {!!bindings.length&&<div className="ce-line"><small>此环境已设 {bindings.length} 项映射，节点或原值变化后旧映射失效。</small>
      <button className="btn small" type="button" onClick={()=>patch({environments:{...draft.environments,[url]:[]}})}>清除此环境映射</button></div>}
    {env&&!image&&<>
      <div className="ce-line"><strong>模型映射 · {fields.length}</strong>
        <input aria-label="筛选模型输入" value={filter} onChange={e=>setFilter(e.target.value)} placeholder="节点、模型名"/>
        <button type="button" className="btn small" disabled={!suggestions.length} onClick={()=>update(suggestions.map(m=>({...m,value:m.suggestion!})))}>匹配唯一同名文件 ({suggestions.length})</button>
      </div>
      <small>仅列出节点提供选项的模型输入。同名不保证权重或精度相同，请核对后点「保存工作流」。原 JSON 不变。</small>
      {list.map(m=><label className="ce-model" key={JSON.stringify([m.nodeId,m.inputName])}>
        <b>#{m.nodeId} {m.kind} · {m.inputName}</b>
        <small>模板 · {m.original}</small>
        <select aria-label={'模型 '+m.nodeId+' '+m.inputName} value={m.value} onChange={e=>update([{...m,value:e.target.value}])}>
          <option value={m.original}>沿用模板{m.choices.includes(m.original)?'':'（未找到）'}</option>
          {m.value!==m.original&&!m.choices.includes(m.value)&&<option disabled value={m.value}>已失效 · {m.value}</option>}
          {m.choices.filter(c=>c!==m.original).map(c=><option key={c} value={c}>{c}</option>)}
        </select>
      </label>)}
    </>}
  </div>;
}
