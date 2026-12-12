// Explicit live Codex test. Sends only synthetic values, persists a new test thread.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path'),assert=require('node:assert/strict');
const {createDirectorAgent}=require('../electron/directorAgent.cjs');
const {randomBytes,randomUUID}=require('node:crypto');
const root=fs.mkdtempSync(path.join(os.tmpdir(),'lh-codex-director-'));
const project='synthetic';
const marker=randomBytes(5).toString('hex');
const jobs=()=>[{id:'abcdefgh',state:'完成',form:{seconds:17},qa:{frames:408,audio:false,issues:[]}}];
const make=()=>createDirectorAgent({root,jobs});
const windows=[{start:0,firstNew:0,overlap:0,endExclusive:131}];
(async()=>{
 const agent=make();
 const log=e=>{if(e.kind!=='delta')console.log(e.kind,e.text);};
 const request={project,mode:'chat',requestId:randomUUID(),skill:true,windows};
 const first=await agent.turn({...request,prompt:'Remember this test code '+marker+'. Call preview_windows once and reply with the final endExclusive number.'},log);
 assert.ok(first.text.includes('131'));
 assert.equal(agent.history(project).messages[0].tools,1);
 const restored=make();
 const next=await restored.turn({...request,requestId:randomUUID(),prompt:'Call list_render_jobs once, then reply only with the remembered test code and the QA frame count.'},log);
 assert.equal(first.threadId,next.threadId);
 assert.ok(next.text.includes(marker)&&next.text.includes('408'));
 assert.equal(restored.history(project).messages[1].tools,1);
 console.log('verified cross-process context and tool availability');
 const stop={...request,requestId:randomUUID(),prompt:'Call preview_windows and explain your timing observations in detail.'};
 const action=restored.turn(stop,e=>{if(e.kind==='tool'||e.kind==='delta')restored.interrupt(stop);});
 await assert.rejects(action,/已停止/);
 assert.equal(restored.history(project).status,'interrupted');
 console.log('verified interrupt');
})().catch(e=>{console.error(e.message);process.exitCode=1;});
