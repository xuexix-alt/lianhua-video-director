// Run only in a disposable directory, see README.md.
import {Agent} from '@mastra/core/agent';
import {createTool} from '@mastra/core/tools';
import {createOpenAICompatible} from '@ai-sdk/openai-compatible';
import {z} from 'zod';
import fs from 'node:fs';
import {Workspace, LocalFilesystem} from '@mastra/core/workspace';
import assert from 'node:assert/strict';
import {DatabaseSync} from 'node:sqlite';
import {telaWindows} from './plan.mjs';

export async function run(){
 const db=new DatabaseSync('lab.sqlite');
 db.exec('CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, data TEXT)');
 if(process.argv.includes('--recover')){
   const events=db.prepare('select data from events order by id').all().map(r=>JSON.parse(r.data));
   db.close();
   assert.equal(events.at(-1).kind,'approval.pending');
   assert.equal(events.filter(e=>e.kind==='tool.done').length,1);
   assert.equal(events.find(e=>e.kind==='tool.done').overlap,124);
   return {recovered:'approval.pending',executed:0};
 }
 db.exec('delete from events');
 const emit=(kind,fields={})=>db.prepare('insert into events(data) values(?)').run(JSON.stringify({kind,...fields}));
 const files=new Map([['preview',['SKILL.md','references/windows.md']]]);
 const read=(id,file)=>{
   assert.ok(files.get(id)?.includes(file));
   const name='fixture/'+id+'/'+file;
   assert.equal(fs.realpathSync(name),fs.realpathSync('fixture')+ (process.platform==='win32'?'\\':'/') + [id,file].join('/').replaceAll('/',process.platform==='win32'?'\\':'/'));
   return fs.readFileSync(name,'utf8');
 };
 assert.throws(()=>read('preview','../other'));
 emit('skill.discovered',{ids:[...files.keys()]});
 const instructions=read('preview','SKILL.md')+'\n'+read('preview','references/windows.md');
 const workspace=new Workspace({filesystem:new LocalFilesystem({basePath:process.cwd(),readOnly:true}),skills:['fixture']});
 await workspace.init();
 try {
   const skill=await workspace.skills.get('preview');
   assert.equal(skill.instructions.trim(),'Use the preview tool.');
   const reference=await workspace.skills.getReference('preview','references/windows.md');
   assert.equal(reference.trim(),read('preview','references/windows.md').trim());
 } finally {await workspace.destroy();}
 emit('skill.loaded');
 const inputSchema=z.object({seconds:z.number().positive().max(3600)}).strict();
 assert.equal(inputSchema.safeParse({seconds:-1}).success,false);
 const preview=createTool({id:'preview',description:'Preview windows',inputSchema,
  execute:async input=>{
   const {seconds}=inputSchema.parse(input);
   const {windows,frames}=telaWindows(seconds,141);
   const overlap=windows.at(-1).overlap;
   emit('tool.done',{seconds,overlap,frames});
   return {overlap,frames};
  }});
 let calls=0;
 const client=createOpenAICompatible({name:'fixture',baseURL:'https://fixture.invalid/v1',apiKey:'mock',fetch:async (_,options)=>{
   const body=JSON.parse(options.body);
   assert.deepEqual(body.tools.map(t=>t.function.name),['preview']);
   assert.ok(++calls<=2);
   if(calls===2)assert.ok(body.messages.some(m=>m.role==='tool'&&m.content.includes('124')));
   const first=calls===1;
   const delta=first?{role:'assistant',tool_calls:[{index:0,id:'call_1',type:'function',function:{name:'preview',arguments:'{"seconds":15}'}}]}:{role:'assistant',content:'preview complete'};
   const chunk=(data,end)=>'data: '+JSON.stringify({id:'answer',model:'fixture',object:'chat.completion.chunk',created:1,choices:[{index:0,delta:data,finish_reason:end}]})+'\n\n';
   return new Response(chunk(delta,null)+chunk({},first?'tool_calls':'stop')+'data: [DONE]\n\n',{headers:{'content-type':'text/event-stream'}});
 }});
 const agent=new Agent({id:'director',name:'Director',instructions,model:client.chatModel('fixture'),tools:{preview}});
 const stream=await agent.stream('Preview 15 seconds',{maxSteps:3,abortSignal:AbortSignal.timeout(15000)});
 const types=[];
 for await(const part of stream.fullStream){
   if(part.type==='error')throw part.payload.error;
   types.push(part.type);emit('stream',{type:part.type});
 }
 assert.equal(calls,2);
 assert.ok(types.includes('tool-result')&&types.includes('text-delta'));
 emit('approval.pending');
 if(process.argv.includes('--crash'))process.exit(73);
 db.close();
 return {node:process.versions.node,electron:process.versions.electron,calls,types};
}
if(!process.versions.electron)console.log(await run());
