import {DirectorProvider,type ReviewProvider} from './DirectorProvider';
import {directorText,continuityGuide} from '../directorText';
import type {TextApiConfig} from '../types';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {Sparkles,X} from 'lucide-react';
import type {Project,ViewKey} from '../types';
import type {TelaJob} from '../telaPlan';
import {sendDirectorTurn,type AgentHistory} from '../directorAgent';
import {initialStage,stages,snapshot,proposal,applyProposal,instruction,type Stage} from '../directorWorkspace';
import './DirectorWorkspace.css';

type Props={config:TextApiConfig;project:Project;view:ViewKey;story:string;requirement:string;board:string;busy:boolean;
  current:()=>{project:Project;story:string};onStory:(v:string)=>void;onAppend:(v:string)=>void};
const hints:Record<Stage,string>={
  剧情:'检查动机与因果，保留原有结尾，改善转场。',
  角色资产:'核对人物造型和动作习惯，给出身份连续性要求。',
  分镜:'逐镜检查动作、视线和运镜接续，指出跳切风险。',
  生成:'概括任务状态，列出需要人工检查的任务。',
  审片:'按技术检查和人工结论整理返工清单，区分待验收和已通过。'
};
export default function DirectorWorkspace(props:Props){
  const [open,set]=useState(false);
  if(!window.lianhuaDesktop?.directorAgent&&!props.config.enabled)return null;
  return <>
    <button className="studio-tool dw-trigger" aria-label="导演工作区" title="导演工作区" onClick={()=>set(true)}><Sparkles size={16}/><span>导演助手</span></button>
    {open&&createPortal(<Panel {...props} close={()=>set(false)}/>,document.body)}
  </>;
}
function Panel({config,project,view,story,requirement,board,busy,current,onStory,onAppend,close}:Props&{close:()=>void}){
  const api=window.lianhuaDesktop?.directorAgent;
  const [provider,switchProvider]=useState<ReviewProvider>('text');
  const dialog=useRef<HTMLDialogElement>(null);
  const stop=useRef<AbortController>();
  const [stage,choose]=useState(()=>initialStage(view));
  const [include,select]=useState<Stage[]>([]);
  const people=project.characters.filter(c=>!c.dossier?.archivedIntoCharacterId);
  const [characterId,person]=useState(people[0]?.id||'');
  const [boardId,scene]=useState(project.storyboards.find(b=>b.id===board)?.id||project.storyboards[0]?.id||'');
  const [jobs,load]=useState<TelaJob[]>([]);
  const [history,remember]=useState<AgentHistory>({messages:[]});
  const [question,edit]=useState('');
  const [output,show]=useState('');
  const [status,note]=useState('');
  const [pending,lock]=useState(false);
  const [draft,review]=useState<ReturnType<typeof proposal>>();
  const [reading,read]=useState(false);
  const [jobError,fail]=useState('');
  const [refresh,tick]=useState(0);
  const wantsJobs=include.includes('审片');
  useEffect(()=>{
    const el=dialog.current!;
    el.showModal();
    let alive=true;
    if(provider==='codex')void api?.history(project.id).then(h=>{if(alive)remember(h);}).catch(e=>{if(alive)note(String(e));});
    return ()=>{alive=false;stop.current?.abort();el.close();};
  },[project.id,api,provider]);
  useEffect(()=>{
    if(!wantsJobs)return;
    let alive=true;
    read(true);fail('');load([]);
    const tela=window.lianhuaDesktop?.tela;
    void (tela?tela.jobs(project.id):Promise.reject(Error('未连接 Tela'))).then(j=>{if(alive)load(j);})
      .catch(e=>{if(alive)fail(String(e));}).finally(()=>{if(alive)read(false);});
    return ()=>{alive=false;};
  },[project.id,wantsJobs,refresh]);
  const inputs={project,story,requirement,characterId,boardId,jobs};
  const snap=snapshot(inputs,stage,include);
  const label=snap.target==='story'?'剧情编辑稿':'提示词导演台 · 额外要求';
  const clear=()=>{review(undefined);show('');note('');};
  const disabled=pending||!!draft;
  async function send(asDraft:boolean){
    if(stop.current||draft)return;
    const ctrl=new AbortController();
    stop.current=ctrl;lock(true);clear();
    try{
      const prompt=instruction(snap,question.trim()||hints[stage],asDraft);
      note(provider==='text'?'正在请求文本 API…':'正在请求 Codex…');
      const text=provider==='text'?await directorText(config,continuityGuide+' 只按本轮要求回答，不执行工具或项目修改。',prompt,ctrl.signal,asDraft):await sendDirectorTurn(api!,project.id,prompt,'workspace',false,0,0,ctrl.signal,e=>{
        if(e.kind==='phase')note(e.text);
        if(e.kind==='delta'&&!asDraft)show(old=>old+e.text);
      });
      if(asDraft)review(proposal(snap,text));else show(text);
      note(asDraft?'等待你确认，项目尚未修改。':'只读分析完成');
    }catch(e){show('');note(ctrl.signal.aborted?'本轮已中断。':String(e));}
    finally{
      stop.current=undefined;lock(false);
      if(provider==='codex')void api?.history(project.id).then(remember).catch(()=>{});
    }
  }
  function accept(){
    if(!draft||busy||pending)return;
    try{
      applyProposal(draft,snapshot({...inputs,...current()},stage,include),onStory,onAppend);
      clear();note('已更新'+label+'，未提交生成。');
    }catch(e){note(String(e));}
  }
  return <dialog className="dw" aria-label="导演工作区" ref={dialog} onCancel={e=>{e.preventDefault();if(!pending&&!draft)close();}}>
    <header><Sparkles size={19}/><strong>导演工作区</strong><span>{project.name} · {project.sourceDocuments[0]?.name||'未分章'}</span>
      <button disabled={pending||!!draft} aria-label="关闭工作区" onClick={close}><X size={16}/></button></header>
    <nav>{stages.map(s=><button key={s} disabled={disabled} aria-pressed={stage===s} onClick={()=>{choose(s);select([]);edit('');clear();}}>{s}</button>)}</nav>
    <div className="dw-body">
      <section><strong>本轮附带资料</strong>
        <DirectorProvider label="助手服务" config={config} busy={disabled} value={provider} change={v=>{switchProvider(v);clear();}}/>
        <p>{provider==='text'?'文本 API 仅接收本轮指令和勾选资料，无工具权限。':'沿用本项目的 Codex 历史，包括长视频会话。勾选后可预览。'}</p>
        <fieldset disabled={disabled}>{stages.map(s=><label key={s}><input type="checkbox" checked={include.includes(s)} onChange={e=>{clear();select(e.target.checked?[...include,s]:include.filter(x=>x!==s));}}/>
          {s} · {({剧情:'当前编辑稿',角色资产:'单人资料',分镜:'单组镜头',生成:'项目任务状态',审片:'Tela 技术摘要'})[s]}</label>)}
          {include.includes('角色资产')&&<select aria-label="选择角色" value={characterId} onChange={e=>{person(e.target.value);clear();}}>{!people.length&&<option>暂无角色</option>}{people.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          {include.includes('分镜')&&<select aria-label="选择分镜" value={boardId} onChange={e=>{scene(e.target.value);clear();}}>{!project.storyboards.length&&<option>本章暂无分镜</option>}{project.storyboards.map((b,i)=><option key={b.id} value={b.id}>{i+1} · {b.sourceStoryTitle||'分镜'} · {b.durationSec}s</option>)}</select>}
          {wantsJobs&&<button onClick={()=>tick(n=>n+1)} disabled={reading}>刷新技术检查</button>}
        </fieldset>
        {wantsJobs&&<p>{reading?'正在读取…':jobError||'最多 12 个任务。仅含检查指标与人工结论，不含视频画面。'}</p>}
        <details><summary>查看附带内容 · {snap.data==='{}'?0:snap.data.length} 字符</summary><pre>{snap.data}</pre></details>
        <p>无文件、配置、队列和验收写权限。角色档案与成片保持原样。</p>
        {provider==='codex'&&<details><summary>项目对话 · {history.messages.length}</summary>{history.messages.slice().reverse().map((m,i)=><details key={i}><summary>{m.user.slice(0,52)}</summary><pre>{m.answer}</pre></details>)}</details>}
      </section>
      <section><strong>{stage} · {snap.target?'可提案':'只读咨询'}</strong>
        {!snap.target&&stage!=='生成'&&stage!=='审片'&&<p>勾选「{stage}」并提供对应内容后，可拟定{stage==='剧情'?'剧情草案':'导演要求'}。</p>}
        {stage==='生成'&&view==='tela'&&<div className="dw-buttons">
          <button disabled={disabled} onClick={()=>{
            const panel=document.querySelector<HTMLDetailsElement>('details[data-tela-review]');
            if(!panel){note('请先在 Tela 多参考视频模式添加参考图。');return;}
            close();panel.open=true;
            requestAnimationFrame(()=>{panel.scrollIntoView({block:'center'});panel.querySelector('summary')?.focus();});
          }}>打开 H3 参考校对</button><small>预览各窗图号和同人关系，确认后仅补充参考用途。</small>
        </div>}
        <textarea aria-label="工作区指令"  disabled={disabled} placeholder={hints[stage]} value={question} onChange={e=>edit(e.target.value)}/>
        {!question.trim()&&<small>留空时发送框内示例要求</small>}
        <div className="dw-buttons">{pending?<button onClick={()=>stop.current?.abort()}>中断本轮</button>:!draft&&<>
          <button disabled={wantsJobs&&(reading||!!jobError)} onClick={()=>void send(false)}>只读分析</button>
          {snap.target&&<button className="dw-primary" disabled={busy||wantsJobs&&(reading||!!jobError)} onClick={()=>void send(true)}>{snap.target==='story'?'拟定剧情修改':'拟定追加要求'}</button>}
        </>}</div>
        <p role="status">{status}</p>
        {output&&<pre>{output}</pre>}
        {draft&&<><strong>{draft.target==='story'?'替换剧情编辑稿 · 不保存原文':'追加到提示词导演台 · 额外要求'}</strong>
          <p>修改前</p><pre>{draft.before||'空'}</pre><p>修改后</p><pre className="dw-after">{draft.after}</pre>
          {snap.key!==draft.key&&<p>内容已变化，请丢弃并重新拟定。</p>}
          <div className="dw-buttons"><button onClick={clear}>丢弃草案</button><button className="dw-primary" disabled={busy||snap.key!==draft.key} onClick={accept}>确认{draft.target==='story'?'替换编辑稿':'追加要求'}</button></div>
        </>}
      </section>
    </div>
  </dialog>;
}
