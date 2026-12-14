import {usableAsset} from '../h3AssetDelivery';
import {TelaSwap} from './TelaSwap';
import {TelaAdapters} from './TelaAdapters';
import {useEffect,useState} from 'react';
import {Approval,ExecutionRecord} from './TelaExecution';
import type {RenderPlan,RenderRequest} from '../telaPlan';
import TelaReferenceReview from './TelaReferenceReview';
import TelaRetake from './TelaRetake';
import LongDirector from './LongDirector';
import type {Project,ViewKey,ReferenceAsset,TextApiConfig} from '../types';
import {tailOption,alignTelaSize,telaSizes,telaDefaults,telaPlan,type TelaForm,type TelaJob,type TelaBridge} from '../telaPlan';
import {isVideoDirectorImage} from '../videoDirectorDraft';
import {isVideoDirectorMotionVideo} from '../videoMotionReferences';
import {assetPreviewUrl} from '../media';
import './TelaPanel.css';
import {Cpu,Images,Play,Scan,CircleCheck,SlidersHorizontal} from 'lucide-react';
import ModelCenter,{modelWarning} from './TelaModelCenter';

type Info=Awaited<ReturnType<TelaBridge['info']>>;
type Props={vision:import('../types').VisionApiConfig;project:Project;config:TextApiConfig;input?:Partial<TelaForm>; consumed:()=>void;update:(fn:(p:Project)=>Project)=>void;navigate:(view:ViewKey)=>void};
function modelsFor(info:Info,mode:TelaForm['mode']){
  const match=mode==='image'?/image/i:mode==='frame'?/fl2v/i:/ref2v|remix|viggle[_-]remake/i;
  const risk=(name:string)=>Number(!!modelWarning(info.inventory,'diffusion_models',name));
  return info.models.filter(m=>match.test(m)).sort((a,b)=>risk(a)-risk(b)||Number(/singularity/i.test(b))-Number(/singularity/i.test(a)));
}
function progress(job:TelaJob){
  const entries=Array.from(job.log.matchAll(/window=(\d+\/\d+) step=(\d+\/\d+)/g));
  const last=entries[entries.length-1];
  if(job.state==='完成')return '完成';
  if(job.state==='生成中'&&last)return '窗口 '+last[1]+' · 采样 '+last[2];
  return job.state;
}
export default function TelaPanel({vision,project,config,input,consumed,update,navigate}:Props){
  const api=window.lianhuaDesktop?.tela;
  const key='tela-v1-'+project.id;
  const [form,set]=useState<TelaForm>(()=>{
    let stored;
    try{stored=JSON.parse(localStorage.getItem(key)||'null');}catch{/* use defaults */}
    return {...telaDefaults(),...stored,...input,size:alignTelaSize(input?.size??stored?.size??telaDefaults().size),...(input?{speed:'normal',checkpoint:'',swap:undefined,director:undefined,loras:[],refmods:input.refmods||[],standard25:false,audio:input.audio??(stored?.audio==='forced'?'none':stored?.audio??'none')}:{})};
  });
  const [directing,direct]=useState(false);
  const [center,showCenter]=useState(false);
  const [info,ready]=useState<Info>();
  const [install,setInstall]=useState<Awaited<ReturnType<TelaBridge['status']>>>();
  const [loading,setLoading]=useState(true);
  function applyInfo(data:Info){
    ready(data);
    set(prev=>{
      const options=modelsFor(data,prev.mode);
      const kept=options.includes(prev.checkpoint);
      const checkpoint=kept?prev.checkpoint:options[0]||'';
      const supported=prev.mode==='ref'&&data.pika&&/ref2v/i.test(checkpoint)&&!/w4a8/i.test(checkpoint);
      return {...prev,checkpoint,...(!kept?{swap:undefined,loras:[],refmods:!prev.checkpoint&&prev.mode==='ref'?prev.refmods:[],standard25:false}:{}),
        speed:!kept&&supported&&/singularity.*int8/i.test(checkpoint)?'pika':
          kept&&((prev.speed==='pika'&&supported)||(prev.speed==='turbo'&&data.turbo&&!/convrot/i.test(checkpoint)))?prev.speed:'normal',
        encoder:data.encoders.includes(prev.encoder)?prev.encoder:data.encoders.find(e=>/h3/i.test(e)&&/int4/i.test(e)&&!modelWarning(data.inventory,'text_encoders',e))||data.encoders.find(e=>/h3/i.test(e)&&!modelWarning(data.inventory,'text_encoders',e))||data.encoders[0]||''};
    });
  }
  async function configure(action:'info'|'offline'|'models'){
    if(!api)return;
    setLoading(true);
    const previous=error;
    warn('');
    try{
      const data=await api[action]();
      if(data)applyInfo(data);
      else warn(previous);
    }catch(e){warn(String(e));}
    finally{setLoading(false);}
  }
  useEffect(()=>{
    if(!api||!loading)return;
    const read=()=>api.status().then(setInstall).catch(e=>warn(String(e)));
    void read();
    const timer=setInterval(read,600);
    return ()=>clearInterval(timer);
  },[api,loading]);
  const [error,warn]=useState('');
  const [jobs,list]=useState<TelaJob[]>([]);
  const [sending,busy]=useState(false);
  const patch=(changes:Partial<TelaForm>)=>set(prev=>{
    const reset=(changes.images&&JSON.stringify(changes.images)!==JSON.stringify(prev.images))||
      (changes.mode!==undefined&&changes.mode!==prev.mode)||(changes.clip!==undefined&&changes.clip!==prev.clip)||
      (changes.checkpoint!==undefined&&changes.checkpoint!==prev.checkpoint);
    const next={...prev,...changes,...(reset?{swap:undefined}:{})};
    if(changes.images&&next.mode==='ref'&&!changes.refmods){
      const mods=changes.images.flatMap(id=>usableAsset(project.assets.find(a=>a.id===id))?.h3TelaMod||[]);
      const keep=(prev.refmods||[]).filter(m=>!m.fromAsset||mods.some(v=>v.name===m.name));
      for(const mod of mods)if(!keep.some(v=>v.name===mod.name))keep.push({...mod,fromAsset:true});
      next.refmods=keep;
    }
    return next;
  });
  const image=form.mode==='image',frame=form.mode==='frame';
  const plan=telaPlan(form);
  const images=project.assets.filter(isVideoDirectorImage);
  const clips=project.assets.filter(isVideoDirectorMotionVideo);
  const multi=plan.windows.length>1;
  const remake=/viggle[_-]remake/i.test(form.checkpoint);
  const manual=!remake&&form.speed==='normal'&&!form.standard25;
  const mustPin=multi&&manual&&['res_multistep','dpmpp_2m','dpmpp_2m_sde','er_sde','dpmpp_3m_sde'].includes(form.sampler||'');
  const cfg=multi||remake?1:form.cfg??(form.mode==='ref'&&form.clip?1.5:1);
  const alternative=multi&&!form.prompt.includes('||')?tailOption(form.seconds,form.window,form.overlap):undefined;
  useEffect(()=>{localStorage.setItem(key,JSON.stringify(form));},[key,form]);
  useEffect(()=>{
    if(input)consumed();
    if(!api)return;
    let alive=true;
    void configure('info');
    const poll=()=>api.jobs(project.id).then(result=>{if(alive)list(result);}).catch(e=>warn(String(e)));
    void poll();const timer=setInterval(poll,1800);
    return ()=>{alive=false;clearInterval(timer);};
  },[project.id,api]);
  const [pending,confirm]=useState<RenderPlan>();
  async function prepare(request:RenderRequest){
    if(!api||sending)return;
    busy(true);warn('');
    try{confirm(await api.dryRun(request));}
    catch(e){warn(String(e));}
    finally{busy(false);}
  }
  async function approve(){
    if(!api||!pending?.token||sending)return;
    busy(true);warn('');
    try{
      await api.submit({project:project.id,token:pending.token});
      confirm(undefined);
      list(await api.jobs(project.id));
    }catch(e){warn(String(e));}finally{busy(false);}
  }
  async function submit(){
    if(!api)return;
    busy(true);warn('');
    try{
      const media=[...form.images,...(form.clip?[form.clip]:[])].map(id=>{
        const asset=project.assets.find(a=>a.id===id);
        if(!asset||asset.missing)throw Error('素材缺失，重新选择后再生成。');
        return asset.relativePath?{relativePath:asset.relativePath}:{dataUrl:asset.dataUrl};
      });
      confirm(await api.dryRun({project:project.id,form,prompt:plan.parts.join('\n || \n'),frames:plan.frames,media}));
    }catch(e){warn(String(e));}finally{busy(false);}
  }
  function adopt(job:TelaJob){
    if(!job.file)return;
    const pic=job.form.mode==='image',now=Date.now();
    const item:ReferenceAsset={...job.file,id:'tela-'+job.id,name:'Tela '+(pic?'图片':'视频')+' '+new Date(job.started).toLocaleTimeString(),
      mediaType:pic?'image':'video',type:pic?'reference':'video',role:pic?'style':'motion',referenceRole:pic?'general':'motion',
      source:'generated',mimeType:pic?'image/png':'video/mp4',tags:['Tela',job.form.mode],durationSec:pic?undefined:job.form.seconds,createdAt:now,updatedAt:now};
    update(p=>p.id!==job.project||p.assets.some(a=>a.id===item.id)?p:{...p,assets:[item,...p.assets]});
  }
  if(!api)return <p>请在已启用 Tela 的莲华桌面版中打开。更新主程序后需重新启动。</p>;
  if(center&&info)return <ModelCenter api={api} data={info.inventory} form={form} refresh={applyInfo} close={()=>showCenter(false)} />;
  const issue=info&&(modelWarning(info.inventory,'diffusion_models',form.checkpoint)||modelWarning(info.inventory,'text_encoders',form.encoder)||(form.speed!=='normal'&&modelWarning(info.inventory,'loras',info[form.speed])));
  const preview=images.find(a=>a.id===form.images[0]);
  return <div className="tela-page">
    <header><div title={info?.home} className="tl-engine"><Cpu size={16}/><strong>{info?.version||'本机引擎'}</strong><small>串行生成 · 完成后释放模型</small></div>
      {!image&&<button className="btn" onClick={()=>direct(true)}>分镜合成长视频</button>}
      {info&&<button className="btn" disabled={loading} onClick={()=>showCenter(true)}><SlidersHorizontal size={15}/>模型管理中心</button>}
      <button className="btn" onClick={()=>navigate('assets')}><Images size={15}/>资产库</button>
      <button className="btn primary" disabled={loading||!info||!form.prompt.trim()||sending||!form.checkpoint||!form.encoder} onClick={submit}><Play size={14} fill="currentColor"/>{image?'生成图片':'生成视频'} · 预检</button></header>
    {pending&&<Approval plan={pending} busy={sending} error={error} close={()=>{confirm(undefined);warn('');}} approve={()=>void approve()}/>}
    {directing&&<LongDirector project={project} config={config} form={form} apply={patch} close={()=>direct(false)}/>}
    {error&&<p role="alert">{error}</p>}
    {!info?<section>
      <h3>{loading?(install?.progress||'正在检测 Tela 引擎…'):'本机引擎尚未就绪'}</h3>
      <small>{install?.home}</small>
      <small>首次使用从 GitHub 下载 Tela 0.5.19 Windows cu128（约 626 MiB）。已安装时直接复用。可在模型管理中心下载模型或选择已有目录。</small>
      <small>{install?.url}</small>
      {!loading&&<div className="tl-tabs"><button className="btn" onClick={()=>void configure('info')}>重新检测并安装</button>
        <button className="btn" onClick={()=>void configure('offline')}>选择离线 ZIP</button></div>}
    </section>:<div className="tela-grid"><div>
    <section className="tl-create"><div className="tl-tabs tl-modes">
      {(['ref','frame','image'] as const).map((mode,i)=><button key={mode} className={'btn '+(mode===form.mode?'primary':'')} onClick={()=>{if(mode!==form.mode)patch({mode,director:undefined,loras:[],refmods:[],standard25:false,audio:form.audio==='forced'?'none':form.audio,checkpoint:info?modelsFor(info,mode)[0]||'':'',speed:mode==='ref'&&info?.pika&&/singularity.*int8/i.test(modelsFor(info,mode)[0]||'')?'pika':'normal',clip:'',images:[],size:mode==='image'?'768x768':telaDefaults().size});}}>{['多参考视频','文生 / 首尾帧','H3 生图'][i]}</button>)}
    </div>
    <div className="tl-heading"><h3>画面提示词</h3><small>{form.prompt.length} 字</small></div>
    {form.director&&<div><small>导演稿 · {form.director.sources.length} 镜 · 每窗附加 {form.director.local.length} 字本机画面词。实际内容见下方长视频接续。</small>
      <button className="btn small" onClick={()=>patch({director:undefined})}>移除导演附加词和接续状态</button></div>}
    <textarea aria-label="Tela 提示词" value={form.prompt} placeholder="描述主体、动作、场景和镜头运动…" onChange={e=>patch({prompt:e.target.value})}/>
    <div className="tl-fields">
      <label title="宽高自动对齐 32 的倍数。标准横屏选 1024×576，竖屏选 576×1024。">输出尺寸<select value={form.size} onChange={e=>patch({size:e.target.value})}>{Array.from(new Set([...telaSizes,form.size])).map(s=><option key={s} value={s}>{s}{s==='1024x576'?' · 16:9':s==='576x1024'?' · 9:16':''}</option>)}</select></label>
      <label>种子 · -1 为随机<input type="number" min="-1" value={form.seed} onChange={e=>patch({seed:+e.target.value})}/></label>
      {!image&&<><label>目标秒数 · 24 fps<input type="number" min="0.1" step="0.1" max="3600" value={form.seconds} onChange={e=>patch({seconds:Math.max(0.1,Math.min(3600,+e.target.value))})}/></label>
      <label>声音<select value={form.audio} onChange={e=>patch({audio:e.target.value as TelaForm['audio']})}><option value="none">静音</option><option value="generate">生成声音</option>{form.mode==='ref'&&form.clip&&<option value="forced">参考片原声 · Forced</option>}</select></label></>}
    </div>
    <label>{frame?'首帧 → 尾帧':'参考图 · 按添加顺序编号'}<select value="" disabled={frame&&form.images.length>=2} onChange={e=>{if(e.target.value)patch({images:[...form.images,e.target.value]});}}>
      <option value="">＋ 从资产库添加图片</option>{images.map(a=><option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
    {form.images.map((id,i)=>{const asset=images.find(a=>a.id===id);return <div className="tl-asset" key={i}>{asset&&<img src={assetPreviewUrl(asset)} alt=""/>}<span>{frame?(i?'尾帧':'首帧'):'Picture '+(i+1)} · {asset?.name||'素材缺失'}</span><button className="btn small" onClick={()=>patch({images:form.images.filter((_,k)=>i!==k)})}>移除</button></div>;})}
    {form.mode==='ref'&&form.images.length>0&&<TelaReferenceReview vision={vision} config={config} key={JSON.stringify([project.id,form.prompt,form.images,form.clip,form.seconds,form.window,form.overlap,form.swap?.uses,form.images.map(id=>project.assets.find(a=>a.id===id)?.referenceEntityBinding)])} project={project} form={form} apply={patch}/>}
    {form.mode==='ref'&&<label>动作参考 · Video 1<select value={form.clip} onChange={e=>{const clip=e.target.value;const seconds=clips.find(c=>c.id===clip)?.durationSec;patch({clip,...(!clip&&form.audio==='forced'?{audio:'none' as const}:{}),...(seconds&&seconds>0&&!form.director?{seconds}:{})});}}><option value="">不使用参考片</option>{clips.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
    </section>
    {form.mode==='ref'&&<section><TelaSwap info={info} form={form} project={project} patch={patch}/></section>}
    <section className="tl-compute">
      <div className="tl-heading"><h3>模型与显存</h3><small>{form.budget.toUpperCase()} · {remake?'Remake 6 步':form.standard25?'Euler 25 步':form.speed==='normal'?'引擎 / 手动':form.speed==='pika'?'Pika Flex':'Turbo'}</small></div>
      <details><summary>模型目录</summary>
      <div className="tl-tabs"><button className="btn small" disabled={loading} onClick={()=>void configure('models')}>选择模型目录</button>
        <button className="btn small" disabled={loading} onClick={()=>void configure('info')}>刷新模型</button></div>
      <small>{info.modelRoot}</small></details>
      {issue?<p role="alert">{issue}</p>:form.checkpoint&&form.encoder&&<small className="tl-ok"><CircleCheck size={13}/> 主模型与编码器已检查</small>}
      {(!form.checkpoint||!form.encoder)&&<small>未找到当前模式的模型或文本编码器。请选择包含 diffusion_models、text_encoders 和 vae 的 models 目录，可共用 ComfyUI 模型。</small>}
      <label>主模型<select value={form.checkpoint} onChange={e=>patch({checkpoint:e.target.value,speed:'normal',standard25:false,loras:[],refmods:[]})}>{info&&modelsFor(info,form.mode).map(m=><option key={m}>{m}</option>)}</select></label>
      <label>文本编码器<select value={form.encoder} onChange={e=>patch({encoder:e.target.value})}>{info?.encoders.map(m=><option key={m}>{m}</option>)}</select></label>
      {remake&&<small>Viggle Remake · Euler 6 步 · CFG 1 · 关键帧约束 0.9。请选择参考视频，换人模型还需要人物图或 RefMod。</small>}
      {!image&&!remake&&<><label>采样方案<select value={form.standard25?'std25':form.speed} onChange={e=>{
          const standard25=e.target.value==='std25';
          patch({standard25,speed:standard25?'normal':e.target.value as TelaForm['speed']});
        }}><option value="normal">引擎默认 / 手动 · 无加速</option>
        <option value="std25">标准 25 步 · Euler · 慢速对照</option>
        {frame&&info?.turbo&&!/convrot/i.test(form.checkpoint)&&<option value="turbo">FL2V Turbo · 8 步</option>}
        {!frame&&info?.pika&&/ref2v/i.test(form.checkpoint)&&!/w4a8/i.test(form.checkpoint)&&<option value="pika">Pika Flex · 6 步</option>}</select></label>
        {form.speed!=='normal'&&<label>LoRA 权重<input type="number" step="0.1" value={form.strength} onChange={e=>patch({strength:+e.target.value})}/></label>}</>}
      {!image&&<small>{form.standard25?'采用 25 步固定噪声表，耗时显著增加。':manual&&!form.steps?'不加载加速模型也可能只运行 6 步，具体看日志。':''}
        {multi?' 多窗 CFG 固定 1。'+(mustPin?'当前采样器要求 Pin 接续。':''):form.clip&&!remake?' 单窗人物替换可先试 CFG 1.5。':''}
        {form.size==='768x448'?' 当前约 0.34 MP，建议先短测 1024×576 或 1280×736。':''}</small>}
      {form.mode==='ref'&&info&&<TelaAdapters info={info} form={form} patch={patch}/>}
      {!image&&<details><summary>专业采样 · {remake?'Remake 6 步':form.standard25?'25 步':manual?(form.steps||'自动')+' 步':'加速预设'} · CFG {cfg}</summary>
        <div className="tl-fields">
        <label>CFG<input type="number" min="0.1" step="0.1" disabled={multi||remake} placeholder={String(cfg)} value={multi||remake?1:form.cfg??''} onChange={e=>patch({cfg:e.target.value?+e.target.value:undefined})}/></label>
        <label>采样步数<input disabled={!manual} type="number" min="1" step="1" placeholder="引擎默认" value={remake?6:form.standard25?25:manual?form.steps??'':form.speed==='pika'?6:8} onChange={e=>patch({steps:e.target.value?+e.target.value:undefined})}/></label>
        <label>采样器<select disabled={!manual} value={manual?form.sampler||'':'euler'} onChange={e=>patch({sampler:e.target.value})}><option value="">引擎默认</option>{['lcm','euler','piflow','res_multistep','res_2s','er_sde','euler_ancestral','dpmpp_2m','dpmpp_2m_sde','dpmpp_3m_sde'].map(s=><option key={s}>{s}</option>)}</select></label>
        <label>Shift · 视频/音频<select disabled={!manual} value={manual?form.shift||'':frame?'6/3':''} onChange={e=>patch({shift:e.target.value})}><option value="">引擎默认</option><option>12/3</option><option>6/3</option></select></label></div>
        <small>加速 LoRA 使用配套步数和采样计划。重叠帧数与接续方式在长视频接续中调整。</small>
        <button className="btn small" onClick={()=>patch({standard25:false,speed:'normal',cfg:undefined,steps:undefined,sampler:undefined,shift:undefined,overlap:39,rope:undefined,blend:'auto'})}>恢复默认采样与接续</button></details>}
      <details><summary>显存、注意力与 LoRA</summary><div className="tl-fields"><label>显存预算<select value={form.budget} onChange={e=>patch({budget:e.target.value})}>{['auto','6gb','8gb','10gb','12gb'].map(n=><option key={n}>{n}</option>)}</select></label>
      <label>注意力<select value={form.spark?'on':'off'} onChange={e=>patch({spark:e.target.value==='on'})}><option value="on">Spark 开启</option><option value="off">关闭</option></select></label>
      </div>
      <small>12 GB 显卡建议从 8 GB 预算、INT4 编码器起步。关闭编解码预加载。{form.speed!=='normal'?info?.[form.speed]:''}</small></details>
    </section>
    </div><div>
    <section className="tl-monitor">
      <div className="tl-heading"><h3>{jobs.length?'本机任务 · '+jobs.length:'画面预览'}</h3><small>{form.size.replace('x',' × ')}{image?'':'　·　24 fps　·　'+form.seconds+' s'}</small></div>
      {!jobs.length&&<div className="tl-screen">
        {preview?<img alt="首张参考图" src={assetPreviewUrl(preview)}/>:<><Scan size={32} strokeWidth={1.3}/><strong>等待{image?'图片':'视频'}生成</strong><small>添加参考图后可在这里预览</small></>}
      </div>}
      {jobs.map(job=><article key={job.id}><strong>{new Date(job.started).toLocaleTimeString()} · {progress(job)}</strong>
        <small>{job.form.size} · {job.form.mode==='image'?'生图':job.form.seconds+' 秒'} · {job.retake?'局部重做':job.form.standard25?'Euler 25 步':job.form.speed} · {job.id.slice(0,8)}</small>
        {job.retake&&<small>局部版 · 帧 {job.retake.start}–{job.retake.end-1} · FL2V 标准 · 来源 {job.retake.parentId.slice(0,8)}</small>}
        {job.retake&&<details><summary>本次重做内容 · 种子 {job.retake.seed}</summary><pre>{job.retake.prompt}</pre></details>}
        {job.file&&(job.form.mode==='image'?<img alt="生成结果" src={job.file.url}/>:<video controls src={job.file.url} preload="metadata"/>)}
        {job.fixNote&&<small>{job.fixNote}</small>}
        {job.original&&job.original.relativePath!==job.file?.relativePath&&<details><summary>查看修复前首版</summary><video controls src={job.original.url} preload="metadata"/></details>}
        <div className="tl-tabs">
        {job.file&&<button className="btn small" disabled={project.assets.some(a=>a.id==='tela-'+job.id)} onClick={()=>adopt(job)}>{project.assets.some(a=>a.id==='tela-'+job.id)?'已加入':'加入资产库'}</button>}
        <button className="btn small" onClick={()=>set({...job.form,size:alignTelaSize(job.form.size)})}>{job.retake?'复用原片参数':'复用参数'}</button>
        {!['已取消','失败','完成','中断'].includes(job.state)&&<button className="btn small" onClick={()=>void api.cancel(job.id)}>取消任务</button>}</div>
        <ExecutionRecord job={job} api={api} onResume={()=>void prepare({project:project.id,resumeId:job.id})}/>
        {job.form.mode!=='image'&&job.file?.relativePath&&job.state==='完成'&&<TelaRetake job={job} busy={sending} submit={retake=>prepare({project:project.id,retake})}/>}
        <details open={job.state==='失败'}><summary>运行日志</summary><pre>{job.log}</pre></details>
      </article>)}
    </section>
    {!image&&<section className="tl-timeline"><div className="tl-heading"><h3>长视频接续</h3><small>{plan.frames} 帧　/　{plan.windows.length} 窗</small></div>
      <div className="tl-track">{plan.windows.map((w,i)=><span key={i} title={w.from.toFixed(2)+' – '+w.to.toFixed(2)+' 秒'} style={{flex:w.to-w.from}}>{plan.windows.length<9&&(w.to-w.from)>form.seconds*.12?'窗口 '+(i+1):''}</span>)}</div>
      {multi&&<div className="tl-overlaps" aria-label="橙色为相邻窗口的重叠区">{plan.windows.slice(1).map(w=><span key={w.start} title={'重叠 '+(w.start/24).toFixed(2)+'–'+w.from.toFixed(2)+' 秒'} style={{left:(w.start/24/form.seconds*100)+'%',width:(w.overlap/24/form.seconds*100)+'%'}}/>)}</div>}
      <div className="tl-fields"><label>窗口帧数<select value={form.window} onChange={e=>patch({window:+e.target.value})}>{[0,73,107,124,141,243,362,481].map(n=><option key={n} value={n}>{n===0?'关闭分窗':n===73?'73 · 短片测试':n===141?'141 · 省显存':n+' 帧'}</option>)}</select></label>
      <label>重叠帧数<select value={form.overlap??39} disabled={!multi} onChange={e=>patch({overlap:+e.target.value})}>{[22,39,56].map(n=><option key={n} value={n}>{n} 帧 · {(n/24).toFixed(2)} 秒</option>)}</select></label>
      <label>窗口位置编码<select value={form.rope||'local'} disabled={!multi} onChange={e=>patch({rope:e.target.value as TelaForm['rope']})}><option value="local">Local · 窗内</option><option value="global">Global · 全片</option></select></label>
      <label>接续方式<select disabled={mustPin} value={mustPin?'pin':form.blend} onChange={e=>patch({blend:e.target.value as TelaForm['blend']})}><option value="auto">引擎自动</option><option value="pin">逐窗接续 · Pin</option><option value="average">平均融合</option><option value="warmup">预热接续</option></select></label></div>
      <small>{multi?'橙色为重叠区 · 多窗 CFG '+cfg+' · 重叠 '+(form.overlap??39)+' 帧，尾窗向前对齐。按 [Shot N] 切点分配新动作，或用 || 手动分窗。':'单窗生成，超出目标时长的尾帧会自动裁去。'}</small>
      {alternative&&<button className="btn small" onClick={()=>patch({window:alternative.width})}>优化短尾窗 · 用 {alternative.width} 帧窗，尾窗新增 {alternative.added} 帧</button>}
      {plan.parts.length!==plan.windows.length&&<p role="alert">手动分段数与窗口数不同，请核对。</p>}
      {plan.windows.map((w,i)=><details key={i}><summary>第 {i+1} 窗　{w.overlap>0&&<>重叠 {(w.start/24).toFixed(2)}–{w.from.toFixed(2)} 秒　</>}新增 {w.from.toFixed(2)}–{w.to.toFixed(2)} 秒　承接 {w.overlap} 帧</summary><pre>{plan.parts[i]}</pre></details>)}
      {multi&&<button className="btn small" onClick={()=>patch({director:undefined,prompt:plan.parts.join('\n || \n')})}>转为手动分窗编辑</button>}
    </section>}
    </div></div>}
  </div>;
}
