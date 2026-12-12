// Opt-in real inference. Run a temporary copy via run.ps1 -Live.
const {app,safeStorage}=require('electron');
const fs=require('node:fs'),path=require('node:path');
const {randomBytes}=require('node:crypto');
const assert=require('node:assert/strict');
const data=process.argv[2];
const mode=process.argv[3];
assert.ok(['native','json','director'].includes(mode));
const profile=path.join(__dirname,'live-profile');
fs.mkdirSync(profile);
const {encrypted_key}=JSON.parse(fs.readFileSync(path.join(data,'session','Local State'))).os_crypt;
fs.writeFileSync(path.join(profile,'Local State'),JSON.stringify({os_crypt:{encrypted_key}}));
app.setPath('userData',profile);
app.setPath('sessionData',profile);
app.disableHardwareAcceleration();
let stage='settings',calls=0;
async function run(){
 const config=JSON.parse(fs.readFileSync(path.join(data,'project-state.json'))).settings.textApi;
 assert.ok(config.enabled && config.provider==='openai_compatible' && config.model==='deepseek-v4-pro');
 assert.equal(new URL(config.baseUrl).href,'https://api.deepseek.com/');
 stage='vault';
 config.apiKey=JSON.parse(safeStorage.decryptString(fs.readFileSync(path.join(data,'credentials.safe')))).current.text;
 assert.ok(config.apiKey);
 const {telaWindows}=await import('./plan.mjs');
 let receipt,expected;
 function preview(input){
   assert.deepEqual(input,{seconds:15});
   assert.ok(!receipt);
   const {frames,windows}=telaWindows(input.seconds,141);
   receipt=randomBytes(8).toString('hex');
   expected={frames,overlap:windows.at(-1).overlap,receipt};
   console.log('preview_windows',frames,expected.overlap);
   return expected;
 }
 const signal=AbortSignal.timeout(90000);
 const request=globalThis.fetch;
 globalThis.fetch=async(url,init)=>{
   assert.equal(String(url),'https://api.deepseek.com/v1/chat/completions');
   assert.ok(++calls<=2);
   const body=JSON.parse(init.body);
   assert.equal(body.model,config.model);
   if(mode==='director'){
     assert.ok(!init.body.includes('LOCAL_STYLE_457'));
     assert.ok(init.body.includes('morning light'));
   }
   if(mode==='native'){
     body.thinking={type:'disabled'};
     body.max_tokens=256;
     if(calls===1)assert.deepEqual(body.tools.map(t=>t.function.name),['preview_windows']);
     else assert.ok(receipt && body.messages.some(m=>m.role==='tool' && m.tool_call_id && m.content.includes(receipt)));
   }
   const res=await request(url,{...init,redirect:'error',body:JSON.stringify(body)});
   console.log(mode,calls,res.status);
   return res;
 };
 const summary='Return JSON only with frames, overlap and receipt copied exactly from the tool result.';
 if(mode==='director'){
   stage='director';
   const {runDirector,textProvider}=await import('./director.mjs');
   const {telaDefaults}=await import('./plan.mjs');
   const cuts=['A paper boat floats on a pond.','The boat passes a leaf.','It reaches the shore.'].map((text,i)=>({
     seconds:5,source:String(i),carry:'',label:'',text
   }));
   const result=await runDirector({cuts,local:'LOCAL_STYLE_457',reference:'morning light',direction:'Continuous tracking shot',anchors:''},
     telaDefaults(),signal,e=>console.log(e.kind),textProvider({...config,maxTokens:1024}));
   assert.equal(result.plan.frames,362);
   assert.equal(result.plan.parts.length,4);
   assert.ok(result.plan.parts.every(p=>p.includes('LOCAL_STYLE_457')));
   console.log('director verified, local text excluded from all requests');
   return;
 }
 let answer;
 stage=mode;
 if(mode==='native'){
   const {Agent}=await import('@mastra/core/agent');
   const {createTool}=await import('@mastra/core/tools');
   const {createOpenAICompatible}=await import('@ai-sdk/openai-compatible');
   const {z}=await import('zod');
   const client=createOpenAICompatible({name:'lh',baseURL:'https://api.deepseek.com/v1',apiKey:config.apiKey,fetch:globalThis.fetch});
   const tool=createTool({id:'preview_windows',description:'Preview timeline and obtain receipt',inputSchema:z.object({seconds:z.number()}).strict(),execute:async input=>preview(input)});
   const agent=new Agent({id:'test',name:'Preview',instructions:'Call preview_windows exactly once. '+summary,model:client.chatModel(config.model),tools:{preview_windows:tool}});
   const stream=await agent.stream('Preview 15 seconds.',{maxSteps:2,abortSignal:signal,modelSettings:{maxRetries:0,temperature:0}});
   answer='';
   for await(const part of stream.fullStream){
     if(part.type==='error')throw part.payload.error;
     if(part.type==='text-delta')answer+=part.payload.text;
   }
 }else{
   const {requestTextModel}=await import('./llm.mjs');
   const ask=(system,prompt)=>requestTextModel({...config,maxTokens:256,temperature:0},system,prompt,signal,{jsonObject:true,disableThinking:true});
   const action=JSON.parse(await ask('Return JSON only with action "preview_windows" and seconds as a number.','Preview 15 seconds.'));
   assert.deepEqual(action,{action:'preview_windows',seconds:15});
   answer=await ask(summary,JSON.stringify(preview({seconds:action.seconds})));
 }
 stage='verify';
 assert.ok(receipt && calls===2);
 assert.deepEqual(JSON.parse(answer.trim().replace(/^```(?:json)?\s*|\s*```$/g,'')),expected);
 console.log(mode,'verified exact receipt and values');
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{
 console.error('failed',stage,e?.name,e?.code,e?.cause?.code);
 app.exit(1);
});

