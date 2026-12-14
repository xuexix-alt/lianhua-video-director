import {useState} from 'react';
import {directorCarry,type TelaJob,type Retake} from '../telaPlan';
import {renderH3DeliverySections} from '../h3DeliverySections';

export default function TelaRetake({job,submit,busy}:{job:TelaJob;submit:(request:Retake)=>Promise<void>;busy:boolean}){
  const total=Math.round(job.form.seconds*24);
  const key='lh-retake-v1-'+job.project+'-'+job.id;
  const [draft,set]=useState(()=>{
    const initial={start:0,end:Math.min(total,96),text:'',observation:'',seed:-1};
    try{return {...initial,...JSON.parse(localStorage.getItem(key)||'{}')} as typeof initial;}
    catch{return initial;}
  });
  const [error,warn]=useState('');
  const frameKey=(start:number,end:number)=>key+'-'+start+'-'+end;
  const change=(patch:Partial<typeof draft>)=>{
    const next={...draft,...patch};
    warn('');
    try{
      if(next.start!==draft.start||next.end!==draft.end){
        const saved=localStorage.getItem(frameKey(next.start,next.end));
        next.observation=saved?JSON.parse(saved).observation:'';
      }
      if(patch.observation!==undefined)localStorage.setItem(frameKey(next.start,next.end),JSON.stringify({observation:next.observation}));
      localStorage.setItem(key,JSON.stringify(next));
    }catch{warn('本机未能保存这次审片草稿');}
    set(next);
  };
  const {start,end,seed,text,observation}=draft;
  const ranges=job.form.director?.ranges||[];
  const visual=[job.form.director?.local,text.trim()].filter(Boolean).join('\n');
  const prompt=renderH3DeliverySections({body:'[Shot 1] '+visual},{audioMode:'none'});
  const valid=Number.isInteger(start)&&Number.isInteger(end)&&start>=0&&end<=total&&end-start>=5&&end-start<=360;
  const frameLabel=(frame:number)=>frame+' 帧 · '+(frame/24).toFixed(3)+' 秒';
  const active=ranges.findIndex(r=>r.start<=start&&start<r.end);
  return <details className="tl-retake"><summary>审片与局部重做</summary>
    <div className="tl-retake-inner">
      {ranges.length>0&&<div className="tl-tabs">{ranges.map((r,i)=>
        <button className="btn small" key={i} title={r.label} onClick={()=>change({start:r.start,end:r.end})}>镜 {i+1} · {((r.end-r.start)/24).toFixed(2)}s</button>)}</div>}
      <div className="tl-fields">
        <label>起始帧 · 含<input type="number" min={0} max={total-5} value={start} onChange={e=>change({start:+e.target.value})}/></label>
        <label>结束帧 · 不含<input type="number" min={5} max={total} value={end} onChange={e=>change({end:+e.target.value})}/></label>
      </div>
      <small>{valid?'固定首尾画面 '+frameLabel(start)+' → '+frameLabel(end-1)+'，重做中间 '+(end-start-2)+' 帧。':'单次可选 5–360 帧，请在 0–'+total+' 之间选择。'}</small>
      <div className="tl-tabs">{[start,end-1].map((n,i)=><button className="btn small" key={i} disabled={!valid} onClick={event=>{
        const video=event.currentTarget.closest('article')?.querySelector('video');
        if(video){video.pause();video.currentTime=(n+.25)/24;}
      }}>{i?'查看尾帧':'查看首帧'}</button>)}</div>
      {active>=0&&<small>计划状态 · 镜 {active+1}　{directorCarry(job.form,active,start)||'未填写'}</small>}
      <label>成片观察 · 按区间记在本机<input value={observation} placeholder="实际站位、左右手、动作偏差…" onChange={e=>change({observation:e.target.value})}/></label>
      {job.review?.note&&<small>本版验收意见 · {job.review.note}</small>}
      <label>新的过渡动作<textarea placeholder="描述从第一帧到最后一帧的动作与运镜" value={text} onChange={e=>change({text:e.target.value})}/></label>
      <label>种子 · -1 随机<input type="number" min={-1} value={seed} onChange={e=>change({seed:+e.target.value})}/></label>
      <details><summary>核对局部提示词</summary><pre>{prompt}</pre></details>
      <small>使用本机 FL2V 标准模式，沿用导演画面词。保留原声和区间外画面，整片无损重编码会增加文件大小。原片不变。</small>
      {error&&<small role="alert">{error}</small>}
      <button className="btn primary" disabled={!valid||!text.trim()||busy} onClick={async()=>{
        try{await submit({parentId:job.id,start,end,seed,prompt});warn('');}
        catch(e){warn(String(e));}
      }}>预检局部新版本</button>
    </div>
  </details>;
}
