import {DirectorProvider,type ReviewProvider} from './DirectorProvider';
import {directorText,continuityGuide} from '../directorText';
import type {TextApiConfig} from '../types';
import {useEffect,useRef,useState} from 'react';
import type {Project} from '../types';
import type {TelaForm} from '../telaPlan';
import {sendDirectorTurn} from '../directorAgent';
import {reviewRows,reviewInput,reviewGuide,readReview,fillDirections,referenceLines} from '../telaReview';

import {ReverseUse} from './H3AssetTools';
export default function TelaReferenceReview({form,project,apply,vision,config}:{vision:import('../types').VisionApiConfig;config:TextApiConfig;form:TelaForm;project:Project;apply:(patch:Partial<TelaForm>)=>void}){
  const [provider,choose]=useState<ReviewProvider>('text');
  const api=window.lianhuaDesktop?.directorAgent;
  const [rows,set]=useState(()=>reviewRows(project,form));
  const [busy,lock]=useState(false);
  const [message,note]=useState('');
  const [preview,show]=useState(false);
  const stop=useRef<AbortController>();
  useEffect(()=>()=>stop.current?.abort(),[]);
  const data=reviewInput(form,rows);
  const audit=JSON.parse(data) as {windows:{pictures:number[]}[]};
  const missing=audit.windows.flatMap((w,i)=>rows.some(r=>!w.pictures.includes(r.picture))?[i+1]:[]);
  const invalid=audit.windows.some(w=>w.pictures.some(n=>n<1||n>rows.length));
  const manual=form.prompt.includes('||');
  const patch=()=>{
    const imported=form.director?.imported;
    const prompt=fillDirections(form.prompt,rows);
    const swap=form.swap?{...form.swap,uses:rows.map(r=>r.use.trim())}:undefined;
    if(!imported||imported.master!==form.prompt)return {prompt,swap};
    const anchors=imported.anchors.replace(/^Reference direction <Picture \d+>: .*\r?\n?/gm,'');
    return {prompt,swap,director:{...form.director!,imported:{...imported,master:prompt,anchors:referenceLines(rows)+'\n'+anchors}}};
  };
  async function check(){
    if(stop.current)return;
    const ctrl=new AbortController();stop.current=ctrl;lock(true);note(provider==='text'?'正在使用文本 API 校对…':'正在加载莲华导演技能…');
    try{
      const result=provider==='text'?await directorText(config,continuityGuide+'\n'+reviewGuide,data,ctrl.signal,true):await sendDirectorTurn(api!,project.id,reviewGuide+data,'workspace',true,0,0,ctrl.signal,()=>{});
      set(readReview(result.trim().replace(/^`{3}(?:json)?\s*|\s*`{3}$/gi,''),rows));show(true);note('已生成用途建议，请检查后确认。');
    }catch(e){note(ctrl.signal.aborted?'已中断，原稿保留。':String(e));}
    finally{stop.current=undefined;lock(false);}
  }
  return <details data-tela-review="" className="tl-review"><summary>导演助手 · H3 参考校对　{rows.length} 图 / {audit.windows.length} 窗</summary>
    <small>{missing.length?'缺少完整图号的窗口 '+missing.join('、'):'各窗已包含现有图号'}。{invalid?'存在超出素材数量的图号，请核对。':''} 同一人物编号表示同人多图。</small>
    {rows.map((r,i)=><div key={i}><label>Picture {r.picture} · {r.person?'人物 '+r.person:'参考用途'}
      <input value={r.use} disabled={busy} maxLength={form.swap?160:180} onChange={e=>{set(rows.map((x,n)=>i===n?{...x,use:e.target.value}:x));show(false);}}/></label>
      {!busy&&project.assets.filter(a=>a.id===form.images[i]).map(asset=><ReverseUse key={asset.id} asset={asset} vision={vision} apply={use=>{set(prev=>prev.map((x,n)=>i===n?{...x,use}:x));show(false);}}/>)}</div>)}
    {manual&&<small>手工分窗只显示校对建议，不覆盖各窗正文。</small>}
    <>
      <DirectorProvider label="参考校对方式" config={config} value={provider} busy={busy} change={v=>{choose(v);note('');}}/>
      <details><summary>查看发送内容 · 不含图片和镜头正文</summary><pre>{data}</pre></details>
      <div className="tl-tabs">{!manual&&<button className="btn small" disabled={busy||!form.prompt.trim()} onClick={()=>show(!preview)}>{preview?'收起预览':'预览补齐'}</button>}
      {busy?<button className="btn small" onClick={()=>stop.current?.abort()}>中断</button>:<button className="btn small" disabled={rows.some(r=>r.private)||!form.prompt.trim()} onClick={()=>void check()}>{provider==='text'?'文本 API 校对用途':'Codex 校对用途'}</button>}</div>
      {message&&<small role="status">{message}</small>}
      {preview&&!manual&&<><pre>{patch().prompt}</pre><button className="btn primary" disabled={busy||rows.some(r=>!r.use.trim()||r.use.length>(form.swap?160:180)||/[<>|]/.test(r.use))} onClick={()=>{apply(patch());show(false);}}>{form.swap?'确认写入参考说明和身份锁':'确认写入参考说明'}</button></>}
    </>
  </details>;
}