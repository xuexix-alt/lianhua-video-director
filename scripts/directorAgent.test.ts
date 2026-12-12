import {test} from 'node:test';
import assert from 'node:assert/strict';
import {sendDirectorTurn,type DirectorAgentBridge,type AgentEvent} from '../src/directorAgent';
import {tools} from '../electron/directorAgent.cjs';

test('only numeric window metadata and this project’s recent job summaries are available',()=>{
  const request={project:'A',windows:[{start:0,firstNew:0,endExclusive:97,overlap:0,prompt:'private'}]};
  assert.deepEqual(tools('preview_windows',request),{fps:24,windows:[{start:0,firstNew:0,endExclusive:97,overlap:0}]});
  const jobs=tools('list_render_jobs',request,(project:string)=>{
    assert.equal(project,'A');
    return Array(15).fill({id:'abcdefgh-private',form:{seconds:4,prompt:'private'},dir:'private',
      qa:{frames:97,audio:true,issues:['private']},review:{decision:'accepted',notes:'private'}});
  });
  assert.equal(jobs.length,12);
  assert.equal(jobs[0].qa.issues,1);
  assert.doesNotMatch(JSON.stringify(jobs),/private/);
  assert.throws(()=>tools('submit_render',request),/未授权/);
});

test('stream filters other requests and projects, interrupts once and unsubscribes',async()=>{
  const ctrl=new AbortController();
  const seen:string[]=[];
  let listener:(event:AgentEvent)=>void;
  let unsubscribed=0,interrupts=0;
  const api:DirectorAgentBridge={
    history:async()=>({messages:[]}),reset:async()=>{},
    subscribe:fn=>{listener=fn;return ()=>{unsubscribed++;};},
    interrupt:async key=>{assert.equal(key.project,'A');interrupts++;},
    turn:async({project,requestId})=>{
      const event:AgentEvent={project,requestId,kind:'delta',text:'ok'};
      listener({...event,project:'B'});listener({...event,requestId:'old'});listener(event);
      ctrl.abort();listener(event);
      return {text:'late',model:'test',threadId:'t',turnId:'r'};
    },
  };
  await assert.rejects(sendDirectorTurn(api,'A','test','chat',false,0,4,ctrl.signal,e=>seen.push(e.text)),{name:'AbortError'});
  assert.deepEqual(seen,['ok']);
  assert.equal(interrupts,1);assert.equal(unsubscribed,1);
});
