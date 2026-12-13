import {HardDrive,RefreshCw,FolderOpen,ChevronLeft,Box,AudioLines,Layers,FileType,ScanFace} from 'lucide-react';
import {useEffect,useState} from 'react';
import type {Inventory,ModelRow,TelaBridge,TelaForm} from '../telaPlan';

type Info=Awaited<ReturnType<TelaBridge['info']>>;
type Props={api:TelaBridge;data:Inventory;form:TelaForm;refresh:(info:Info)=>void;close:()=>void};
const gb=(size:number)=>size>=1073741824?(size/1073741824).toFixed(2)+' GiB':Math.ceil(size/1048576)+' MiB';
const fileKey=(dir:string,name:string)=>dir+'/'+name.split('\\').join('/');
export function modelWarning(data:Inventory,dir:string,name:string){
  return data?.rows.find(row=>row.key===fileKey(dir,name))?.warning;
}
function label(key:string){
  if(key.includes('viggle_remake'))return key.includes('swap')?'Viggle 换人':'Viggle 编辑';
  if(key.startsWith('text_encoders/'))return '文本编码器';
  if(key.startsWith('vae/'))return key.includes('audio')?'声音解码器':key.includes('image')?'生图解码器':'视频解码器';
  if(key.startsWith('loras/'))return key.includes('pika')?'多参考加速':'LoRA';
  if(key.startsWith('refmods/'))return '参考素材';
  return /image/i.test(key)?'生图主模型':/fl2v/i.test(key)?'首尾帧主模型':'多参考主模型';
}
const states={pending:'大小一致 · 待核验',different:'与发布版不同',same:'已与发布版一致',missing:'可下载'};
export default function ModelCenter({api,data,form,refresh,close}:Props){
  const [busy,setBusy]=useState(false);
  const [message,say]=useState('');
  const [progress,report]=useState('');
  const [filter,choose]=useState('全部');
  const [confirm,ask]=useState<{row:ModelRow;action:'install'|'restore'}>();
  useEffect(()=>{
    let alive=true;
    const timer=setInterval(async()=>{
      const next=await api.manage({action:'progress'}).catch(()=>'');
      if(!alive)return;
      if(progress&&!next&&!busy)void api.info().then(refresh).catch(e=>say(String(e)));
      report(next);
    },600);
    return ()=>{alive=false;clearInterval(timer);};
  },[api,busy,progress,refresh]);
  useEffect(()=>{
    if(confirm)document.querySelector('.tl-center')?.scrollTo({top:0});
  },[confirm]);
  const pending=data.rows.filter(r=>r.match==='pending');
  const alerts=data.rows.filter(r=>r.warning||r.match==='different');
  const locked=busy||!!progress;
  async function run(action:'check'|'verify'|'install'|'restore'|'scan'|'models',row?:ModelRow){
    document.querySelector('.tl-center')?.scrollTo({top:0});
    setBusy(true);say('');ask(undefined);
    try{
      if(action==='models'){
        const info=await api.models();if(info){refresh(info);choose('全部');}
        return;
      }
      if(action!=='scan'){
        const targets=action==='verify'&&!row?pending:[row];
        for(const target of targets)await api.manage({action,key:target?.key,base:data.base});
      }
      const info=await api.info();
      refresh(info);
      choose('全部');
      const count=(state:string)=>info.inventory.rows.filter(r=>r.match===state).length;
      say(action==='check'||action==='verify'?'发现 '+count('different')+' 项差异，'+count('pending')+' 项待核验，'+count('missing')+' 项可下载。':
        action==='restore'?'已切换到备份版本。':action==='install'?'已通过大小、SHA-256 和尺寸校验，安装完成。':'本地规格已刷新。');
    }catch(e){say(String(e).replace(/^.*Error: /,''));void api.info().then(refresh).catch(()=>{});}
    finally{setBusy(false);report('');}
  }
  const selected=[fileKey('diffusion_models',form.checkpoint),fileKey('text_encoders',form.encoder),...(form.loras||[]).map(m=>fileKey('loras',m.name)),...(form.refmods||[]).map(m=>fileKey('refmods',m.name))];
  const mode=form.mode==='image'?'生图':form.mode==='ref'?'多参考':'首尾帧';
  const needs=[mode+'主模型','文本编码器',form.mode==='image'?'生图解码器':'视频解码器',...(form.audio!=='none'&&form.mode!=='image'?['声音解码器']:[])];
  const missing=needs.filter(name=>!data.rows.some(r=>r.local&&!r.warning&&label(r.key)===name));
  const visible=data.rows.filter(r=>filter==='全部'||(filter==='本地已装'?r.local:filter==='可下载'? !r.local:alerts.includes(r))).sort((a,b)=>{
    const score=(r:ModelRow)=>selected.includes(r.key)?0:r.warning||r.match==='different'?1:!r.local&&missing.includes(label(r.key))?2:r.local?3:4;
    return score(a)-score(b);
  });
  return <div className="tela-page tl-center">
    <header><div><strong>模型管理中心</strong><small>{data.base}</small></div>
      <button className="btn" disabled={locked} onClick={()=>run('models')}><FolderOpen size={15}/>选择目录</button>
      <button className="btn" disabled={locked} onClick={()=>run('scan')}>重新扫描</button>
      <button className="btn primary" disabled={locked} onClick={()=>run('check')}><RefreshCw size={14}/>检查更新</button>
      <button className="btn" disabled={locked} onClick={close}><ChevronLeft size={14}/>返回生成</button>
    </header>
    <section className="tl-catalog">
      <h3>{mode} · {missing.length?'建议补齐 '+missing.join('、'):'已找到基础组件'}　·　本地 {data.rows.filter(r=>r.local).length} 项</h3>
      <details><summary>选型建议与更新来源</summary><small>12 GB 显存优先选 INT8 主模型、INT4 编码器和 8 GB 预算。文件大小是磁盘占用。生图缺专用解码器时可尝试已有视频解码器。</small>
      <small>更新源为 ModelScope 上的 Comfy-Org MiniMax-H3、H3-Image 与 Viggle/Viggle-Remake。仅比对受支持的同名文件，自定义权重保持原样。{data.checked?'上次查询 '+data.checked:'点击检查更新查看可下载的组件。'}</small></details>
      {data.notice&&<p role="alert">{data.notice}</p>}
      <div className="tl-tabs">{['全部','本地已装','需留意','可下载'].map((f,i)=><button key={f} className={'btn small '+(filter===f?'primary':'')} onClick={()=>choose(f)}>{f} {i===2?alerts.length:''}</button>)}
        {!!pending.length&&<button className="btn small" disabled={locked} onClick={()=>run('verify')}>完整核验 {pending.length} 项 · 读取 {gb(pending.reduce((n,r)=>n+r.size,0))}</button>}
      </div>
      {locked?<div className="tl-tabs" role="status">{progress||'正在处理…'}{progress&&<button className="btn small" onClick={()=>api.manage({action:'stop'})}>取消操作</button>}</div>:message&&<strong role="status">{message}</strong>}
      {confirm&&<article className="tl-confirm"><strong>{confirm.action==='restore'?'恢复备份，如有当前版本则交换两份文件':'下载并替换同名文件，保留原版供回退'} · {confirm.row.key}</strong>
        <small>文件有差异不代表本机版本已过时。共享此目录的其他程序也会受到影响，请确认它们没有正在使用此文件。</small>
        <div className="tl-tabs"><button className="btn primary" disabled={locked} onClick={()=>run(confirm.action,confirm.row)}>确认{confirm.action==='restore'?'回退':'更新'}</button><button className="btn" onClick={()=>ask(undefined)}>取消</button></div></article>}
      {!visible.length&&<small>{data.checked?'此分类暂无项目':'可检查更新，或选择已有的 models 目录。'}</small>}
      {visible.map(r=>{
        const Icon=r.key.startsWith('text_encoders')?FileType:r.key.includes('audio')?AudioLines:r.key.startsWith('vae')?ScanFace:r.key.startsWith('loras')?Layers:r.key.startsWith('refmods')?HardDrive:Box;
        const insufficient=!!r.total&&(r.free??0)<r.total+268435456;
        return <article key={r.key} className="tl-model" data-state={r.warning||r.match==='different'?'alert':selected.includes(r.key)?'selected':r.match}>
          <span className="tl-kind"><Icon size={19}/></span>
          <div><strong>{label(r.key)} {selected.includes(r.key)?' · 当前选择':!r.local&&missing.includes(label(r.key))?' · 建议补齐':''}</strong>
            <small title={r.key}>{r.key.split('/').slice(1).join('/')}</small>
            {r.local&&<small>本地 {gb(r.size)}　{r.spec?r.spec:''}</small>}
            {r.warning&&<b>{r.warning}</b>}
          </div>
          <div><strong>{r.match?states[r.match]:r.managed?'尚未比对':'本地自定义'}</strong>
            {r.total&&<small>发布版 {gb(r.total)} · 可用 {gb(r.free??0)}</small>}
            <div className="tl-tabs">
              {r.match==='pending'&&<button className="btn small" disabled={locked} onClick={()=>run('verify',r)}>核验 SHA-256</button>}
              {(r.match==='different'||(r.match==='missing'&&!r.backup))&&<button className="btn small primary" disabled={locked||insufficient} onClick={()=>r.local?ask({row:r,action:'install'}):run('install',r)}>{insufficient?'空间不足':r.local?'更新至发布版':'下载'}</button>}
              {r.backup&&<button className="btn small" disabled={locked} onClick={()=>ask({row:r,action:'restore'})}>回退</button>}
            </div>
          </div>
        </article>;
      })}
    </section>
  </div>;
}
