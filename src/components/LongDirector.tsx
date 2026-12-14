import {useEffect,useRef,useState} from 'react';
import {ArrowDown,ArrowUp,Plus,Trash2,X} from 'lucide-react';
import type {Project,TextApiConfig} from '../types';
import {tailOption,type TelaForm} from '../telaPlan';
import {parsePreset,type Entry} from '../directorPresets';
import {assetPreviewUrl} from '../media';
import SkillReader from './SkillReader';
import {reviewRows,referenceLines} from '../telaReview';
import DirectorChat from './DirectorChat';
import type {Ask} from '../directorRuntime';
import DirectorImport from './DirectorImport';
import {currentChapterAdaptation} from '../storyDirector/model';
import {isVideoDirectorImage} from '../videoDirectorDraft';
import {isNsfwPrivateProfileAsset} from '../nsfwPrivateAssets';
import {compileDirector,selectedSkills,modelInput,runDirector,storyboardCuts,textProvider,type Brief,type Cut,type DirectorEvent} from '../directorRuntime';
import './LongDirector.css';

type Props={project:Project;form:TelaForm;config:TextApiConfig;close:()=>void;apply:(patch:Partial<TelaForm>)=>void};
type Library={name:string;entries:Entry[]};
function Presets({add}:{add:(text:string,target:'local'|'reference')=>void}){
  const [books,setBooks]=useState<Library[]>([]);
  const [index,pick]=useState(0);
  const [selected,select]=useState<string[]>([]);
  const [query,filter]=useState('');
  const [notice,note]=useState('');
  const book=books[index];
  function choose(i:number){pick(i);select([]);filter('');}
  function load(files:{name:string;data?:unknown}[]){
    const next:Library[]=[],errors:string[]=[];
    for(const file of files){
      try{next.push({name:file.name,entries:parsePreset(file.data)});}
      catch{errors.push(file.name);}
    }
    note(errors.length?'未读到有效条目 · '+errors.join('、'):'');
    if(next.length){setBooks(next);choose(0);}
  }
  async function companion(){
    try{
      const read=window.lianhuaDesktop?.tela?.presets;
      if(!read){note('重启莲华后可读取旧预设，也可以直接导入 JSON。');return;}
      load(await read());
    }catch{note('未找到改写器的 preset_paths.json，请导入预设 JSON。');}
  }
  const text=book?.entries.filter(e=>selected.includes(e.id)).map(e=>e.text).join('\n\n')||'';
  return <details className="ld-presets"><summary>从提示词组合选取　{book?.name}</summary>
    <div className="ld-row"><button className="btn small" onClick={companion}>读取改写器预设</button>
      <label className="btn small">导入 JSON<input hidden type="file" multiple accept=".json" onChange={async e=>{
        const files=Array.from(e.target.files||[]);e.target.value='';
        load(await Promise.all(files.map(async f=>{
          try{return {name:f.name,data:JSON.parse((await f.text()).replace(/^\uFEFF/,''))};}
          catch{return {name:f.name};}
        })));
      }}/></label></div>
    {notice&&<small>{notice}</small>}
    {book&&<>
      <select aria-label="选择预设" value={index} onChange={e=>choose(+e.target.value)}>{books.map((b,i)=><option key={i} value={i}>{b.name} · {b.entries.length} 条</option>)}</select>
      <input placeholder="搜索名称或正文" value={query} onChange={e=>filter(e.target.value)}/>
      <div className="ld-row"><button className="btn small" onClick={()=>select(book.entries.filter(e=>e.enabled).map(e=>e.id))}>按预设启用</button><button className="btn small" onClick={()=>select([])}>清空勾选</button><small>{selected.length} 条 · {text.length} 字</small></div>
      <div className="ld-entries">{book.entries.filter(e=>(e.name+' '+e.text).toLowerCase().includes(query.toLowerCase())).map(e=>
        <div key={e.id}><input type="checkbox" aria-label={e.name} checked={selected.includes(e.id)} onChange={ev=>select(ev.target.checked?[...selected,e.id]:selected.filter(id=>id!==e.id))}/>
          <details><summary>{e.name}{!e.enabled?' · 原禁用':''}</summary><pre>{e.text}</pre></details></div>)}</div>
      <div className="ld-row">{(['local','reference'] as const).map(target=><button className="btn small" key={target} disabled={!text} onClick={()=>{add(text,target);select([]);}}>{target==='local'?'加入本机画面词':'加入 AI 改写参考'}</button>)}</div>
    </>}
  </details>;
}

function restore(key:string):Brief{
  try{
    const saved=JSON.parse(localStorage.getItem(key)||'null');
    if(Array.isArray(saved?.cuts))return saved;
  }catch{/* empty local workspace */}
  return {cuts:[],direction:'',reference:'',local:'',anchors:''};
}
export default function LongDirector({project,form:base,config,apply,close}:Props){
  const key='lh-director-v1-'+project.id;
  const [brief,set]=useState(()=>restore(key));
  const form=base.mode==='ref'&&brief.images?{...base,images:brief.images}:base;
  const adaptation=project.storyDevelopment?currentChapterAdaptation(project):undefined;
  const withRefs=form.mode==='ref'&&Boolean(form.images.length||form.clip);
  const active=withRefs?brief:{...brief,anchors:''};
  const [events,log]=useState<DirectorEvent[]>([]);
  const [error,warn]=useState('');
  const [storageError,storageWarn]=useState(false);
  const reviewKey=key+'-review';
  const identity=JSON.stringify([form.mode,form.images,form.clip,form.audio,form.overlap]);
  const [result,preview]=useState<ReturnType<typeof compileDirector>|undefined>(()=>{
    try{
      const saved=JSON.parse(localStorage.getItem(reviewKey)||'null');
      if(saved?.identity===identity&&saved?.source===JSON.stringify(brief))
        return compileDirector({...active,cuts:saved.cuts},{...form,window:saved.baseWidth===form.window?saved.width:form.window});
    }catch{/* invalid or obsolete review */}
  });
  const [busy,working]=useState(false);
  const dialog=useRef<HTMLDialogElement>(null);
  const controller=useRef<AbortController>();
  const boards=project.storyboards.filter(b=>!b.sourceStale&&!project.sequencePlans.some(p=>p.id===b.sequencePlanId&&p.sourceStale))
    .sort((a,b)=>b.updatedAt-a.updatedAt);
  const title=(b:typeof boards[number])=>b.sourceStoryTitle||project.scenes.find(s=>s.id===b.sceneId)?.title||'未命名剧情';
  const [id,pick]=useState(boards[0]?.id||'');
  const board=boards.find(b=>b.id===id);
  const {cuts}=brief;
  const available=new Set(cuts.flatMap(c=>c.references||[]));
  const suggested=project.assets.filter(a=>available.has(a.id)&&!form.images.includes(a.id)&&!a.missing&&isVideoDirectorImage(a)&&!isNsfwPrivateProfileAsset(a));
  const seconds=cuts.reduce((sum,c)=>sum+c.seconds,0);
  useEffect(()=>{
    const el=dialog.current!;el.showModal();
    return ()=>{controller.current?.abort();el.close();};
  },[]);
  useEffect(()=>{
    try{
      localStorage.setItem(key,JSON.stringify(brief));
      if(result)localStorage.setItem(reviewKey,JSON.stringify({identity,source:JSON.stringify(brief),cuts:result.cuts,baseWidth:form.window,width:result.patch.window}));
      else localStorage.removeItem(reviewKey);
      storageWarn(false);
    }catch{storageWarn(true);}
  },[brief,key,result,identity,reviewKey,form.window]);
  function change(patch:Partial<Brief>){
    set(prev=>({...prev,...patch}));preview(undefined);log([]);warn('');
  }
  function edit(i:number,patch:Partial<Cut>){change({cuts:cuts.map((c,j)=>i===j?{...c,...patch}:c)});}
  function move(i:number,n:number){
    const next=cuts.slice();next.splice(i+n,0,...next.splice(i,1));change({cuts:next});
  }
  function append(list:typeof boards){
    const added=list.flatMap(b=>storyboardCuts(b,title(b)));
    if(form.mode!=='ref'){change({cuts:cuts.concat(added)});return;}
    const ids=new Set(added.flatMap(c=>c.references||[]));
    const images=Array.from(new Set([...form.images,...project.assets.filter(a=>ids.has(a.id)&&!a.missing&&isVideoDirectorImage(a)&&!isNsfwPrivateProfileAsset(a)).map(a=>a.id)]));
    const rows=reviewRows(project,{...form,images,prompt:''}).filter(r=>!brief.anchors.includes('<Picture '+r.picture+'>'));
    change({images,anchors:[brief.anchors,referenceLines(rows)].filter(Boolean).join('\n'),
      cuts:cuts.concat(added.map(c=>({...c,pictures:images.flatMap((id,i)=>c.references?.includes(id)?[i+1]:[])})))});
  }
  async function run(ai:boolean,agent?:Ask){
    if(controller.current)return;
    const ctrl=new AbortController();controller.current=ctrl;
    working(true);warn('');log([]);preview(undefined);
    try{
      const output=await runDirector(active,form,ctrl.signal,e=>log(prev=>[...prev,e]),agent||(ai?textProvider(config):undefined));
      preview(output);
    }catch(e){if(!ctrl.signal.aborted)warn(e instanceof SyntaxError?'模型未返回有效 JSON，原分镜已保留。':String(e));}
    finally{working(false);controller.current=undefined;}
  }
  const alternative=result&&tailOption(result.patch.seconds,result.patch.window,form.overlap);
  const replan=(width:number)=>result&&preview(compileDirector({...active,cuts:result.cuts},{...form,window:width}));
  function editBoundary(index:number,key:string,value:string){
    if(!result)return;
    // Preserve the original editable draft separately from the reviewed AI text.
    const update=(items:Cut[])=>items.map((cut,i)=>{
      if(i!==index)return cut;
      const windowStates={...cut.windowStates};
      if(value.trim())windowStates[key]=value.replace(/\|\|/g,' ');
      else delete windowStates[key];
      return {...cut,windowStates};
    });
    const next=compileDirector({...active,cuts:update(result.cuts)},{...form,window:result.patch.window});
    set(prev=>({...prev,cuts:update(prev.cuts)}));
    preview(next);
  }
  let outgoing='';
  try{outgoing=modelInput(active,form.window,form.overlap);}catch{/* show actionable message on run */}
  return <dialog ref={dialog} className="ld" aria-label="分镜合成长视频" onCancel={e=>{e.preventDefault();if(!busy)close();}}>
    <div className="ld-bar"><strong>长视频导演</strong><small>{project.name}　/　{cuts.length} 镜 · {seconds.toFixed(2)} 秒</small>
      <button className="btn small" disabled={busy} onClick={close} aria-label="关闭导演"><X size={16}/></button></div>
    <div className="ld-columns">
      <fieldset disabled={busy}>
        <h3>01　编排分镜</h3>
        <DirectorImport project={project} brief={brief} form={form} change={change}/>
        {boards.length>0?<><select aria-label="选择分镜稿" value={id} onChange={e=>pick(e.target.value)}>{boards.map(b=><option key={b.id} value={b.id}>{title(b)} {b.segmentIndex!=null?'· 段 '+b.segmentIndex:''} · {b.shots.length} 镜 · {b.durationSec}s</option>)}</select>
        <div className="ld-row"><button className="btn small" disabled={!board} onClick={()=>append([board!])}>追加分镜稿</button>
          {board?.sequencePlanId&&<button className="btn small" onClick={()=>append(boards.filter(b=>b.sequencePlanId===board.sequencePlanId).sort((a,b)=>(a.segmentIndex??0)-(b.segmentIndex??0)))}>按顺序追加整组</button>}</div></>:<small>还没有可用的分镜稿，可以直接手写镜头。</small>}
        <div className="ld-row"><button className="btn small" onClick={()=>change({cuts:cuts.concat({source:'manual',label:'手写镜头',seconds:5,text:'',carry:''})})}><Plus size={13}/>手写一镜</button>
        <small>本机自动保存 · 不改原分镜</small></div>
        {cuts.map((c,i)=><article key={i}>
          <div className="ld-row"><b>{i+1}</b><small>{c.label}</small>
            <button aria-label="上移" disabled={!i} onClick={()=>move(i,-1)}><ArrowUp size={14}/></button>
            <button aria-label="下移" disabled={i===cuts.length-1} onClick={()=>move(i,1)}><ArrowDown size={14}/></button>
            <button aria-label="移除" onClick={()=>change({cuts:cuts.filter((_,j)=>j!==i)})}><Trash2 size={14}/></button></div>
          {!!c.pictures?.length&&<small>图卡 {c.pictures.join('、')} {c.origin?' · 原片 '+c.origin.start+'–'+c.origin.end+' 秒':''}</small>}
          <textarea aria-label={'第 '+(i+1)+' 镜'} value={c.text} placeholder="画面、动作、运镜和台词" onChange={e=>edit(i,{text:e.target.value})}/>
          <div className="ld-row"><input aria-label="镜头秒数" type="number" min=".1" step=".1" value={c.seconds||''} onChange={e=>edit(i,{seconds:+e.target.value})}/>秒
            <input aria-label="接续状态" placeholder="跨窗延续的姿态、位置" value={c.carry} onChange={e=>edit(i,{carry:e.target.value,locked:true})}/></div>
          {c.endState!==undefined&&<label className="ld-row">镜尾状态
            <input aria-label="镜尾状态" title="仅在下一窗从下一镜开始时使用，留空沿用接续状态。转场时不继承。" placeholder="留空沿用接续状态" value={c.endState} onChange={e=>edit(i,{endState:e.target.value})}/></label>}
          <div className="ld-row">
            <button className="btn small" aria-pressed={!!c.locked} onClick={()=>edit(i,{locked:!c.locked})}>{c.locked?'已锁定接续状态':'允许 AI 更新状态'}</button>
            {i>0&&<button className="btn small" aria-pressed={!!c.reset} onClick={()=>edit(i,{reset:!c.reset})}>{c.reset?'切换场景':'连续动作'}</button>}
          </div>
        </article>)}
      </fieldset>
      <fieldset disabled={busy}>
        <h3>02　提示词组装</h3>
        <small>词条和分镜草稿按项目保存在本机。</small>
        <Presets add={(text,target)=>change({[target]:[brief[target],text].filter(Boolean).join('\n\n')})}/>
        <label>本机画面词 · 每窗保留<textarea value={brief.local} placeholder="直接写入 Tela，可放自定义词源，仅本机使用" onChange={e=>change({local:e.target.value})}/></label>
        <small>只放需要出现在画面描述里的词句。长篇改写规则放在下方参考区。</small>
        {form.mode==='ref'&&suggested.length>0&&<details><summary>分镜关联图片 · {suggested.length} 张可添加</summary>
          <small>点击后按顺序加入参考。AI 仅收到镜头中的图卡编号。</small>
          <div className="ld-row">{suggested.map(a=><button key={a.id} className="btn small" onClick={()=>{
            const images=form.images.concat(a.id);
            change({images,cuts:cuts.map(c=>c.references?.includes(a.id)?{...c,pictures:[...new Set([...(c.pictures||[]),images.length])]}:c)});
          }}>＋ {a.name}</button>)}</div>
        </details>}
        {!!brief.images?.length&&form.mode==='ref'&&<details><summary>草稿图卡 · 按编号替换</summary>
          {form.images.map((id,i)=><label key={i}>Picture {i+1}
            {project.assets.filter(a=>a.id===id&&!a.missing).map(a=><img key={id} width="64" height="64" style={{objectFit:'contain'}} src={assetPreviewUrl(a)} alt={a.name}/>)}
            <select value={id} onChange={e=>change({images:form.images.map((v,j)=>i===j?e.target.value:v)})}>
              {!project.assets.some(a=>a.id===id)&&<option value={id}>素材已移除 · 请选择替代图</option>}
              {project.assets.filter(a=>a.id===id||isVideoDirectorImage(a)&&!a.missing&&!isNsfwPrivateProfileAsset(a)).map(a=><option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>)}
          <small>确认写入时按以上编号同步到 Tela。替换图片不会自动修改已有角色文字。</small>
        </details>}
        {withRefs&&<label>参考关系 · 确认写入的编号
          <small>{[...form.images,form.clip].filter(Boolean).map((id,i)=>(i<form.images.length?'<Picture '+(i+1)+'>':'<Video 1>')+' '+(project.assets.find(a=>a.id===id)?.name||'缺失')).join(' · ')}</small>
          <textarea value={brief.anchors} placeholder="填写主体与参考编号的对应关系" onChange={e=>change({anchors:e.target.value})}/></label>}
        <SkillReader add={text=>change({reference:[brief.reference,text].filter(Boolean).join('\n\n')})}/>
        <label>AI 改写参考<textarea value={brief.reference} placeholder="只在点击 AI 改写后发送" onChange={e=>change({reference:e.target.value})}/></label>
        <label>本次导演要求 · AI 专用<textarea value={brief.direction} placeholder="动作衔接、节奏、风格等" onChange={e=>change({direction:e.target.value})}/></label>
        {adaptation&&<details><summary>当前章节已采纳的剧情修订 · {adaptation.changes.length}</summary>
          {adaptation.changes.map(item=><button key={item.id} className="btn small" onClick={()=>change({direction:[brief.direction,item.action+' '+item.title,item.rationale,item.impact].filter(Boolean).join('\n')})}>＋ {item.title}</button>)}
        </details>}
        <button className="btn small" aria-pressed={!!brief.superDirector} onClick={()=>change({superDirector:!brief.superDirector})}>{brief.superDirector?'已启用超级导演 · 点击关闭':'启用超级导演运镜与调度'}</button>
        <details><summary>本次技能 · {selectedSkills(active).length} 项</summary>{selectedSkills(active).map(s=><details key={s.name}><summary>{s.name}</summary><pre>{s.rule}</pre></details>)}</details>
        <details><summary>核对发送内容 · {outgoing.length} 字</summary><small>常规改写发往 {config.model}，Codex 改写发往本机 Codex 登录的服务，另附所列技能及工具格式指令。不会发送媒体文件和本机画面词。</small><pre>{outgoing||'请补全分镜'}</pre></details>
      </fieldset>
      <div className="ld-preview">
        <h3>03　审阅接续</h3>
        <DirectorChat config={config} project={project.id} busy={busy} seconds={seconds} width={form.window} overlap={form.overlap} outgoing={outgoing}
          lock={working} run={ask=>run(true,ask)} adopt={text=>change({direction:[brief.direction,text].filter(Boolean).join('\n')})}/>
        <small>24 fps · {form.window?(result?.patch.window??form.window)+' 帧 / 窗':'单窗'} · {form.audio==='none'?'静音':form.audio==='forced'?'参考片原声':'生成声音'}</small>
        <div className="ld-row"><button className="btn" disabled={busy||!cuts.length} onClick={()=>void run(false)}>本地组装</button>
        {busy?(controller.current&&<button className="btn" onClick={()=>controller.current?.abort()}>停止</button>):<button className="btn primary" disabled={!config.enabled||!cuts.length} onClick={()=>void run(true)}>用文本 API 改写分镜</button>}</div>
        <small>{config.enabled?config.model+' · 最多 2 次请求':'文本 API 未启用，可先本地组装'}</small>
        {storageError&&<p role="alert">本机草稿保存失败，请先保留文本。</p>}
        {error&&<p role="alert">{error}</p>}
        <div role="status">{events.map((e,i)=><small key={i}>· {e.message}</small>)}</div>
        {!result&&!events.length&&<p>先选镜头，再预览实际交给 Tela 的分窗提示词。本地组装保留镜头原文，跳过 AI 参考和导演要求。</p>}
        {result&&<>
          {!events.length&&<small>已恢复上次预览 · 未自动提交</small>}
          <strong>{result.plan.frames} 帧 · 成片 {result.patch.seconds.toFixed(2)} 秒</strong>
          {alternative&&<article><b>尾窗只有 {result.plan.windows[result.plan.windows.length-1].endExclusive-result.plan.windows[result.plan.windows.length-1].firstNew} 帧新画面</b>
            <small>改用 {alternative.width} 帧窗，尾窗可新增 {alternative.added} 帧（{(alternative.added/24).toFixed(2)} 秒）。保持总时长和已写好的分镜。</small>
            <button disabled={busy} className="btn small" onClick={()=>replan(alternative.width)}>采用建议窗宽</button></article>}
          {result.patch.window!==form.window&&<button disabled={busy} className="btn small" onClick={()=>replan(form.window)}>恢复原窗宽 · {form.window} 帧</button>}
          <div className="ld-track"><small>分镜</small>{result.patch.director.ranges.map((r,i)=><span key={i} style={{flex:r.end-r.start}} title={r.label}>{i+1}</span>)}</div>
          <div className="ld-track windows"><small>新增</small>{result.plan.windows.map((w,i)=><span key={i} style={{flex:w.endExclusive-w.firstNew}} title={'窗 '+(i+1)}>{i+1}</span>)}</div>
          {result.plan.windows.map((w,i)=><details key={i} open={i===0}>
            <summary>窗 {i+1}　{w.from.toFixed(2)}–{w.to.toFixed(2)} 秒</summary>
            <small>镜 {result.ledger[i].shots.map(n=>n+1).join('、')} · 新增 {w.endExclusive-w.firstNew} 帧 · 重叠 {w.overlap} 帧{w.to-w.from<1?' · 新增不足 1 秒，建议核对尾窗':''}</small>
            {result.ledger[i].continuing&&<small>计划承接 · 本镜已进行 {(result.ledger[i].elapsedFrames/24).toFixed(2)} 秒，剩余 {(result.ledger[i].remainingFrames/24).toFixed(2)} 秒　{result.ledger[i].plannedState||'未填写姿态，沿用上一窗动作'}</small>}
            {result.ledger[i].boundaryKey&&<label>此窗接续状态 · 镜 {result.ledger[i].shots[0]+1} · 第 {w.firstNew} 帧
              <input disabled={busy} placeholder="留空沿用本镜状态，只写画面和动作进度"
                value={result.cuts[result.ledger[i].shots[0]].windowStates?.[result.ledger[i].boundaryKey!]??''}
                onChange={e=>editBoundary(result.ledger[i].shots[0],result.ledger[i].boundaryKey!,e.target.value)}/>
              <small>仅用于当前镜头位置和窗宽，随预览写入 Tela。不会发给改写模型。</small>
            </label>}
            {!result.ledger[i].continuing&&result.ledger[i].plannedState&&<small>承接上一镜末态 · {result.ledger[i].plannedState}</small>}
            {result.ledger[i].reset&&<small>新场景开始</small>}
            <pre>{result.plan.parts[i]}</pre></details>)}
          <button disabled={busy} className="btn small" onClick={()=>change({cuts:result.cuts})}>用本次结果继续编辑分镜</button>
        </>}
      </div>
    </div>
    <div className="ld-bar"><small>写入将同步提示词、时长、窗宽和参考图。生成前请核对编号。</small>
      <button className="btn primary" disabled={!result||busy} onClick={()=>{if(result){apply(result.patch);close();}}}>确认写入 Tela</button></div>
  </dialog>;
}
