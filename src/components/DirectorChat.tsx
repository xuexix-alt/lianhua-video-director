import {DirectorProvider,type ReviewProvider} from './DirectorProvider';
import {directorText,continuityGuide} from '../directorText';
import type {TextApiConfig} from '../types';
import {useEffect,useRef,useState} from 'react';
import {sendDirectorTurn,type AgentEvent,type AgentHistory} from '../directorAgent';
import type {Ask} from '../directorRuntime';

type Props={
  config:TextApiConfig;project:string;busy:boolean;seconds:number;width:number;overlap?:number;outgoing:string;
  run:(ask:Ask)=>Promise<void>;lock:(value:boolean)=>void;adopt:(text:string)=>void;
};
export default function DirectorChat({config,project,busy,seconds,width,overlap,outgoing,run,lock,adopt}:Props){
  const api=window.lianhuaDesktop?.directorAgent;
  const [provider,choose]=useState<ReviewProvider>('text');
  const [reply,answer]=useState('');
  const codex=provider==='codex';
  const [history,load]=useState<AgentHistory>({messages:[]});
  const [question,edit]=useState('');
  const [skill,enable]=useState(true);
  const [attach,check]=useState(false);
  const [stream,append]=useState('');
  const [steps,record]=useState<string[]>([]);
  const [error,warn]=useState('');
  const stop=useRef<AbortController>();
  const [sending,setSending]=useState(false);
  const [resetting,reset]=useState(false);
  const [rewrite,structured]=useState(false);
  useEffect(()=>{
    let alive=true;
    if(codex&&api)void api.history(project).then(h=>{if(alive)load(h);}).catch(e=>warn(String(e)));
    return ()=>{alive=false;stop.current?.abort();};
  },[project,api,codex]);
  const refresh=async()=>{if(codex&&api)load(await api.history(project));};
  const receive=(e:AgentEvent)=>{
    if(e.kind==='delta')append(s=>s+e.text);
    else record(s=>[...s,e.kind==='tool'?(e.text==='preview_windows'?'工具 · 读取分窗':'工具 · 查询本项目任务'):e.text]);
  };
  async function send(asRewrite:boolean){
    if((codex&&!api)||busy||stop.current)return;
    const ctrl=new AbortController();
    stop.current=ctrl;setSending(true);structured(asRewrite);warn('');append('');record([]);reset(false);
    const message=question.trim();
    try{
      if(asRewrite){
        await run(async (system,input,signal)=>{
          const cancel=()=>ctrl.abort();
          signal.addEventListener('abort',cancel,{once:true});
          try{
            const prompt=[system,'Use the provided JSON and user direction for this turn. Ignore stale shots from prior turns. Return JSON only, with no code fence.',input,message].join('\n\n');
            if(!codex)return await directorText(config,system+(skill?'\n'+continuityGuide:''),[input,message].filter(Boolean).join('\n'),ctrl.signal,true);
            return await sendDirectorTurn(api!,project,prompt,'rewrite',skill,seconds,width,ctrl.signal,receive,overlap);
          }finally{signal.removeEventListener('abort',cancel);}
        });
      }else{
        lock(true);
        const prompt=attach&&outgoing?message+'\n\n当前分镜数据\n'+outgoing:message;
        if(!codex){
          answer(await directorText(config,'用中文分析分镜和接续。没有实际画面或队列访问权限。'+(skill?continuityGuide:''),prompt,ctrl.signal));
        }else await sendDirectorTurn(api!,project,prompt,'chat',skill,seconds,width,ctrl.signal,receive,overlap);
        edit('');
      }
    }catch(e){warn(ctrl.signal.aborted?'已停止本轮，未提交渲染。':String(e));}
    finally{
      stop.current=undefined;setSending(false);lock(false);
      await refresh().catch(e=>warn(String(e)));
    }
  }
  return <details className="ld-presets ld-chat">
    <summary>导演问答与改写 · {codex?'Codex':'文本 API'}</summary>
    <DirectorProvider label="分镜助手服务" config={config} value={provider} busy={busy} change={v=>{choose(v);warn('');record([]);}}/>
    {!codex?<><small>单轮请求，仅发送本次指令及选中的分镜文字。无法查询任务。</small>
      {reply&&<><pre>{reply}</pre><button disabled={busy} className="btn small" onClick={()=>adopt(reply)}>加入导演要求</button></>}</>:<>
    <small>{history.model||'使用本机 Codex 登录'} · 对话保存在 Codex 和本机。可读取分窗数字、最近 12 个任务的状态及技术检查摘要，无提交权限。</small>
    {history.status==='interrupted'&&<small>上一轮已停止，可继续补充要求。</small>}
    {(history.messages.length>0||history.threadId)&&<>
      <div className="ld-messages">{history.messages.slice().reverse().map((m,i)=>
        <details key={history.messages.length-i} open={i===0}>
          <summary>{m.user.split('\n')[0].slice(0,60)} · {m.tools} 次工具调用</summary>
          <pre>{m.answer}</pre>
          {m.user!=='改写当前分镜'&&<button disabled={busy} className="btn small" onClick={()=>adopt(m.answer)}>加入导演要求</button>}
        </details>)}</div>
      <button className="btn small" disabled={busy} onClick={async()=>{
        if(!resetting){reset(true);return;}
        try{await api!.reset(project);await refresh();reset(false);record([]);append('');warn('');}
        catch(e){warn(String(e));}
      }}>{resetting?'确认另开会话 · 保留 Codex 历史':'另开会话'}</button>
    </>}
    </>}
    <textarea aria-label={codex?'Codex 导演指令':'文本 API 导演指令'} disabled={busy} placeholder="例如，检查尾窗是否太短，或查询最近任务的验收情况…" value={question} onChange={e=>edit(e.target.value)}/>
    <label><input type="checkbox" checked={skill} disabled={busy} onChange={e=>enable(e.target.checked)}/>加载莲华导演技能</label>
    <label><input type="checkbox" checked={attach} disabled={busy||!outgoing} onChange={e=>check(e.target.checked)}/>提问时附上当前分镜</label>
    <small>改写会发送中栏可核对的分镜内容、技能规则及上方指令。媒体文件和本机画面词不发送。</small>
    <div className="ld-row">{sending?<button className="btn" onClick={()=>stop.current?.abort()}>中断本轮</button>:<>
      <button className="btn" disabled={busy||!question.trim()} onClick={()=>void send(false)}>提问</button>
      <button className="btn primary" disabled={busy||!outgoing} onClick={()=>void send(true)}>{codex?'用 Codex 改写':'用文本 API 改写'}</button>
    </>}</div>
    <div role="status">{steps.map((s,i)=><small key={i}>{s}</small>)}</div>
    {sending&&stream&&<pre>{rewrite?'正在接收分镜 · '+stream.length+' 字':stream}</pre>}
    {error&&<p role="alert">{error}</p>}
  </details>;
}
