import {useState} from 'react';
import type {Project} from '../types';
import type {Brief} from '../directorRuntime';
import type {TelaForm} from '../telaPlan';
import {isVideoDirectorImage} from '../videoDirectorDraft';
import {isNsfwPrivateProfileAsset} from '../nsfwPrivateAssets';
import {parseFeihou,resolveFeihou,type FeihouPlan} from '../feihouPlan';

type Props={project:Project;brief:Brief;form:TelaForm;change:(patch:Partial<Brief>)=>void};
export default function DirectorImport({project,brief,form,change}:Props){
  const [plan,show]=useState<FeihouPlan>();
  const [bindings,bind]=useState<Record<number,string>>({});
  const [error,warn]=useState('');
  const images=project.assets.filter(a=>isVideoDirectorImage(a)&&!a.missing&&!isNsfwPrivateProfileAsset(a));
  const video=project.assets.find(a=>a.id===form.clip&&!a.missing);
  const issue=plan&&((plan.video||plan.slots.length)&&form.mode!=='ref'?'请切到多参考视频模式。':
    plan.video&&!video?'请先在 Tela 选择动作参考视频。':
    video?.durationSec&&plan.blocks.some(b=>b.end>video.durationSec!+1/24)?'源区间超过当前视频时长。':'');
  const exportPlan=()=>{
    const blob=new Blob([JSON.stringify({version:1,projectId:project.id,brief,images:form.images,clip:form.clip},null,2)],{type:'application/json'});
    const a=document.createElement('a');
    a.href=URL.createObjectURL(blob);a.download='长视频分镜计划.json';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  return <details className="ld-presets"><summary>导入 FeiHou 分镜 · 保存计划</summary>
    <div className="ld-row">
      <label className="btn small">选择 MD<input type="file" hidden accept=".md,.markdown,.txt" onChange={async e=>{
        const f=e.target.files?.[0];e.target.value='';
        if(!f)return;
        warn('');show(undefined);
        try{
          const parsed=parseFeihou(await f.text(),f.name);
          bind(Object.fromEntries(parsed.slots.map(slot=>[slot,images.find(a=>a.id===form.images[slot-1])?.id||''])));
          show(parsed);
        }catch(err){warn(String(err));}
      }}/></label>
      <button className="btn small" disabled={!brief.cuts.length} onClick={exportPlan}>保存计划 JSON</button>
    </div>
    <small>计划含本机画面词和导入原文，仅保存到本机。导入不执行脚本。</small>
    {plan&&<>
      <strong>{plan.name} · {plan.blocks.length} 块</strong>
      <small>按原片秒数计算镜长，成片从当前草稿末尾顺接。拆点生成连续镜，保留一份原始动作描述。Tela 共用整套参考，未裁切源视频。</small>
      {video&&<small>Video 1 · {video.name}</small>}
      {plan.header&&<pre>{plan.header}</pre>}
      {plan.slots.map(n=><label key={n}>原图卡 {n}
        <select value={bindings[n]||''} onChange={e=>bind({...bindings,[n]:e.target.value})}>
          <option value="">选择本项目图片</option>
          {images.map(a=><option key={a.id} value={a.id}>{a.name} · {a.id.slice(-5)}</option>)}
        </select>
      </label>)}
      {plan.blocks.map((b,i)=><details key={i}><summary>{i+1}　{b.start}–{b.end}s · {b.continued?'接续':i?'硬切':'开场'} {b.split.length?' · 拆点 '+b.split.join(' / '):''}</summary>
        <pre>{b.body}</pre>
      </details>)}
      {plan.notes.map((n,i)=><small key={i}>{n}</small>)}
      <small>页头、声音策略、分段参数和以下附加指令只保留原文。实际使用 Tela 的 24 fps、音轨和窗宽设置。</small>
      {plan.blocks.map((b,i)=>b.other.length>0&&<pre key={i}>块 {i+1}　{b.other.join('\n')}</pre>)}
      {issue&&<p role="alert">{issue}</p>}
      <div className="ld-row">
        <button className="btn primary" disabled={!!issue||plan.slots.some(n=>!images.some(a=>a.id===bindings[n]))} onClick={()=>{
          try{
            const mapped=resolveFeihou(plan,bindings,form.images,brief.cuts.length);
            change({cuts:[...brief.cuts,...mapped.cuts],images:mapped.images.length?mapped.images:undefined,imports:[...(brief.imports||[]),{name:plan.name,raw:plan.raw}]});
            show(undefined);warn('');
          }catch(e){warn(String(e));}
        }}>确认追加到草稿</button>
        <button className="btn" onClick={()=>show(undefined)}>取消</button>
      </div>
    </>}
    {error&&<p role="alert">{error}</p>}
    {brief.imports?.map((doc,i)=><details key={i}><summary>查看原文 · {doc.name}</summary><pre>{doc.raw}</pre></details>)}
  </details>;
}
