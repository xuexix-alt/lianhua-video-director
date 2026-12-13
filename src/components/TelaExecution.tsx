import {reviewTelaContinuity} from '../telaPreflight';
import {useEffect,useRef,useState} from 'react';
import {telaWindows} from '../telaPlan';
import type {RenderPlan,TelaBridge,TelaJob,TelaReview} from '../telaPlan';

function Manifest({plan:p}:{plan:RenderPlan}){
  const target=p.expected;
  const warnings=reviewTelaContinuity(p);
  const arg=(key:string)=>p.args.includes(key)?p.args[p.args.indexOf(key)+1]:undefined;
  const knots=arg('--knots');
  return <>
    <div className="tl-contract">
      <div><small>交付</small><b>{target.size.replace('x',' × ')}</b></div>
      <div><small>{target.image?'图片':'24 fps · '+target.frames+' 帧'}</small><b>{target.image?'1 张':(target.frames/24).toFixed(2)+' 秒'}</b></div>
      <div><small>{p.retake?'局部生成':p.windows+' 窗'}</small><b>{p.frames} 帧</b></div>
      <div><small>实际种子</small><b>{p.seed}</b></div>
    </div>
    {p.retake&&<strong>替换第 {p.retake.start+1}–{p.retake.end-2} 帧 · 来源 {p.retake.parentId.slice(0,8)}</strong>}
    <small>{target.image?'图片':p.retake?'保留原声':arg('--audio')==='forced'?'参考片原声':target.audio?'生成音轨':'静音'} · {p.engine.version} · 本机执行</small>
    {!target.image&&<small>采样 {knots?knots.split(',').length-1+' 步':arg('--steps')||'引擎默认'} · {arg('--sampler')||'自动'} · CFG {arg('--cfg')} · Spark {arg('--spark')} {arg('--window-blend')&&' · 接续 '+arg('--window-blend')}</small>}
    {p.swap&&<details open><summary>单人替换 · 原脸弱化 {p.swap.blur||'关闭'} · {p.swap.fix?'两次渲染':'一次渲染'}</summary>
      <small>{p.swap.uses.join(' / ')} · 检测多人时{p.swap.skipMulti?'跳过该帧的脸部处理':'停止脸部处理'}</small>
      {p.swap.fix&&<><small>修复强度 {p.swap.denoise} · 保留首版</small><pre>{p.swap.prompt}</pre><pre>{JSON.stringify(p.swap.args)}</pre></>}
    </details>}
    <small>{p.models.map(m=>m.name).join('　/　')}</small>
    {warnings.length>0&&<details open><summary>导演助手 · 接续提醒 {warnings.length} 项（仅本机检查）</summary>
      <ul>{warnings.map(note=><li key={note}>{note}</li>)}</ul></details>}
    {p.refs.length>0&&<details open><summary>参考顺序 · {p.refs.length}</summary>
      {p.refs.map((r,i)=><small key={i}>{i+1}. {r.name} · {r.sha256.slice(0,12)}</small>)}</details>}
    <details><summary>完整提示词 · {p.prompt.length} 字</summary><pre>{p.prompt}</pre></details>
    <details><summary>执行参数与文件指纹</summary>
      <pre>{JSON.stringify({engine:p.engine,models:p.models,promptHash:p.promptHash,refs:p.refs,args:p.args},null,2)}</pre>
      <small>模型记录文件大小与修改时间，未对大模型做全量哈希。</small></details>
  </>;
}
export function Approval({plan,busy,close,approve,error}:{plan:RenderPlan;busy:boolean;close:()=>void;approve:()=>void;error:string}){
  const ref=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const el=ref.current!;el.showModal();return ()=>el.close();},[]);
  return <dialog ref={ref} className="tl-approval" aria-label="执行确认" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <div className="tl-approval-body">
      <h3>{plan.resume?'恢复任务':'生成前确认'} · {plan.id.slice(0,8)}</h3>
      <Manifest plan={plan}/>
      <p>{plan.ready?'已核对成片哈希，仅继续入库。':plan.reuse?'检测到已有生成结果，只继续后处理与入库，不调用 GPU。':plan.resume?'没有可复用的完整输出，将重新生成整个任务。':'确认后占用本机 GPU，不调用云端生成接口。'}</p>
      {error&&<p role="alert">{error}</p>}
      <div className="tl-tabs"><button className="btn" disabled={busy} onClick={close}>返回</button>
        <button className="btn primary" disabled={busy} onClick={approve}>{plan.reuse?'继续后处理':plan.resume?'确认重新生成':'确认加入队列'}</button></div>
    </div>
  </dialog>;
}
export function ExecutionRecord({job,api,onResume}:{job:TelaJob;api:TelaBridge;onResume:()=>void}){
  const [plan,set]=useState<RenderPlan>();
  const [note,edit]=useState(job.review?.note||'');
  const [error,warn]=useState('');
  const [saved,mark]=useState<TelaReview>();
  const qa=job.qa,review=saved||job.review;
  const seams=job.file&&job.form.mode!=='image'?telaWindows(job.form.seconds,job.form.window,job.form.overlap).windows.slice(1):[];
  async function decide(decision:TelaReview['decision']){
    try{mark(await api.review({project:job.project,id:job.id,decision,note}));warn('');}catch(e){warn(String(e));}
  }
  return <>
    {job.recoverable&&<button className="btn small" onClick={onResume}>检查恢复方式 · {job.checkpoint}</button>}
    {job.checkpoint&&<details onToggle={e=>{
      if(e.currentTarget.open&&!plan)void api.details({project:job.project,id:job.id}).then(set).catch(e=>warn(String(e)));
    }}><summary>执行清单 · {job.checkpoint}</summary>
      <small>{job.events?.map(e=>e.state).join(' → ')}</small>
      {plan&&<Manifest plan={plan}/>}</details>}
    {qa&&<small>实测 {qa.size} · {qa.frames} 帧{job.form.mode!=='image'?' · '+qa.seconds.toFixed(2)+' 秒 · '+(qa.audio?'有音轨':'静音'):''} · {qa.issues.length?qa.issues.join('、'):'技术检查通过'}</small>}
    {job.file&&<details><summary>人工验收 · {review?.decision||'待审片'}</summary>
      <small>核对人物身份、动作接缝、道具、画面漂移和音画同步。返工时在下方选择问题区间。</small>
      {!!seams.length&&<label>跳到重叠区前 0.5 秒
        <select value="" onChange={e=>{
          const player=e.currentTarget.closest('article')?.querySelector('video');
          if(player&&e.target.value){player.currentTime=Math.max(0,+e.target.value-.5);void player.play().catch(()=>{});}
        }}><option value="">选择预估接缝</option>
        {seams.map((s,i)=><option key={s.start} value={s.start/24}>窗 {i+1} → {i+2} · {(s.start/24).toFixed(3)}–{s.from.toFixed(3)} 秒</option>)}</select>
      </label>}
      <input aria-label="审片意见" value={note} placeholder="例如 5–8 秒右手动作跳变" onChange={e=>edit(e.target.value)}/>
      <div className="tl-tabs"><button className="btn small" onClick={()=>void decide('通过')}>确认通过</button>
        <button className="btn small" onClick={()=>void decide('需返工')}>标记需返工</button></div>
    </details>}
    {error&&<p role="alert">{error}</p>}
  </>;
}
