// Inspect the actual app-selected binary. Only --live sends a turn and enables the read-only preview.
import {spawn,execFileSync} from 'node:child_process';
import {createInterface} from 'node:readline';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
const live=process.argv.includes('--live');
const preview=live ? (await import('./plan.mjs')).telaWindows : null;
const exe=process.argv[2];
let active, turn, receipt, finalText='', deltas=0, finish;
const completed=new Promise(resolve=>{finish=resolve});
assert.ok(exe && path.isAbsolute(exe));
const cwd=fs.mkdtempSync(path.join(os.tmpdir(),'lh-probe-'));
const env={...process.env};
for(const k of Object.keys(env)) if(k.startsWith('OPENAI_')||k.startsWith('CODEX_')&&k!=='CODEX_HOME')delete env[k];
const disabled=['shell_tool','unified_exec','plugins','remote_plugin','hooks','view_image','multi_agent','shell_snapshot','apps','code_mode','memories','image_generation'];
console.log(execFileSync(exe,['--version'],{encoding:'utf8'}).trim());
const proc=spawn(exe,['app-server','--listen','stdio://',...disabled.flatMap(f=>['-c','features.'+f+'=false']),'-c','web_search="disabled"','-c','notify=[]','-c','skills.include_instructions=false','-c','cloud.skills.enabled=false'],{cwd,env,stdio:['pipe','pipe','ignore'],windowsHide:true});
let seq=0;
const pending=new Map();
const send=data=>proc.stdin.write(JSON.stringify(data)+'\n');
createInterface({input:proc.stdout}).on('line',line=>{
 const msg=JSON.parse(line);
 const p=msg.params;
 if(active && p?.threadId===active){
   if(msg.method==='turn/started') turn=p.turn.id;
   if(msg.method==='item/tool/call' && turn && p.turnId===turn && p.callId && !p.namespace &&
      p.tool==='preview_windows' && !receipt && p.arguments?.seconds===15 && Object.keys(p.arguments).length===1){
     const {frames,windows}=preview(15,141);
     receipt=randomBytes(8).toString('hex');
     const text=JSON.stringify({frames,overlap:windows.at(-1).overlap,receipt});
     console.log('item/tool/call',p.tool,frames,windows.at(-1).overlap);
     return send({id:msg.id,result:{success:true,contentItems:[{type:'inputText',text}]}});
   }
   if(msg.method==='item/agentMessage/delta' && p.turnId===turn)deltas++;
   if(msg.method==='item/completed' && p.turnId===turn && p.item?.type==='agentMessage')finalText=p.item.text;
   if(msg.method==='turn/completed' && p.turn.id===turn){if(p.turn.error) console.log('turn error',p.turn.error.codexErrorInfo, String(p.turn.error.message).replace(/https?:\/\/\S+|[\w-]{30,}/g,'[redacted]').slice(0,180));finish(p.turn.status);}
 }
 if(msg.method && msg.id!=null)return send({id:msg.id,error:{code:-32601,message:'No tool access'}});
 if(msg.id!=null)pending.get(msg.id)?.(msg);
});
function rpc(method,params){
 return new Promise((resolve,reject)=>{
  const id=++seq;
  const timer=setTimeout(()=>reject(Error(method+' timeout')),15000);
  pending.set(id,msg=>{
    clearTimeout(timer);pending.delete(id);
    if(msg.error)reject(Error(method+' '+msg.error.code));else resolve(msg.result);
  });
  send({method,params,id});
 });
}
try{
 await rpc('initialize',{clientInfo:{name:'lh_probe',title:'Lianhua read-only probe',version:'1'},capabilities:{experimentalApi:true}});
 send({method:'initialized'});
 const {config}=await rpc('config/read',{cwd,includeLayers:false});
 const mcp_servers=Object.fromEntries(Object.keys(config.mcp_servers||{}).map(k=>[k,{enabled:false}]));
 const models=await rpc('model/list',{limit:100});
 const skills=await rpc('skills/list',{cwds:[cwd]});
 console.log({models:models.data.length,skillEntries:skills.data[0]?.skills?.length});
 const model=models.data.find(m=>m.model==='gpt-6.2-sol')?.model || models.data.find(m=>m.isDefault)?.model;
 console.log({model});
 const res=await rpc('thread/start',{cwd,model,baseInstructions:'Use only the requested preview tool and report its result exactly.',modelProvider:'openai',ephemeral:true,approvalPolicy:'never',sandbox:'read-only',config:{mcp_servers},dynamicTools:[{type:'function',name:'preview_windows',description:'Read-only preview fixture',inputSchema:{type:'object',properties:{seconds:{type:'number'}},required:['seconds'],additionalProperties:false}}]});
 assert.equal(res.sandbox.type,'readOnly');assert.ok(res.thread.id);
 console.log('thread/start accepted dynamicTools, readOnly',res.approvalPolicy);
 const thread=await rpc('thread/read',{threadId:res.thread.id,includeTurns:false});
 assert.equal(thread.thread.id,res.thread.id);
 console.log('thread/read matched');
 if(live){
   assert.equal(res.approvalPolicy,'never');
   active=res.thread.id;
   const text='Call preview_windows exactly once with seconds=15. Only use this tool. Reply with the exact receipt, frames and overlap from its result, nothing else.';
   const started=await rpc('turn/start',{threadId:active,input:[{type:'text',text,text_elements:[]}]});
   turn=started.turn.id;
   const timeout=setTimeout(()=>finish('timeout'),90000);
   const status=await completed;
   clearTimeout(timeout);
   console.log({status,deltas,called:!!receipt});
   assert.equal(status,'completed');
   assert.ok(receipt && finalText.includes(receipt) && finalText.includes('362') && finalText.includes('124'));
   console.log('Codex receipt verified');
 }
}finally{
 proc.stdin.end();proc.kill();
 await fs.promises.rm(cwd,{recursive:true,force:true,maxRetries:3});
}