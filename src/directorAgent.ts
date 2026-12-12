import {telaWindows} from './telaPlan';

export type AgentMessage={user:string;answer:string;tools:number};
export type AgentHistory={threadId?:string;model?:string;status?:string;messages:AgentMessage[]};
type RequestKey={project:string;requestId:string};
export type AgentEvent=RequestKey&{kind:'phase'|'tool'|'delta';text:string};
export interface DirectorAgentBridge{
  history:(project:string)=>Promise<AgentHistory>;
  reset:(project:string)=>Promise<void>;
  turn:(request:RequestKey&{prompt:string;mode:'chat'|'rewrite'|'workspace';skill:boolean;windows:ReturnType<typeof telaWindows>['windows']})=>Promise<{text:string;model:string;threadId:string;turnId:string}>;
  interrupt:(key:RequestKey)=>Promise<void>;
  subscribe:(receive:(e:AgentEvent)=>void)=>()=>void;
}

export async function sendDirectorTurn(api:DirectorAgentBridge,project:string,prompt:string,mode:'chat'|'rewrite'|'workspace',skill:boolean,
  seconds:number,width:number,signal:AbortSignal,receive:(e:AgentEvent)=>void,overlap=39){
  signal.throwIfAborted();
  const key={project,requestId:crypto.randomUUID()};
  const cancel=()=>{void api.interrupt(key).catch(()=>{});};
  const unsubscribe=api.subscribe(e=>{
    if(!signal.aborted&&e.project===project&&e.requestId===key.requestId)receive(e);
  });
  signal.addEventListener('abort',cancel,{once:true});
  try{
    const result=await api.turn({...key,prompt,mode,skill,windows:seconds>0?telaWindows(Math.round(seconds*24)/24,width,overlap).windows:[]});
    signal.throwIfAborted();
    return result.text;
  }finally{
    signal.removeEventListener('abort',cancel);unsubscribe();
  }
}
