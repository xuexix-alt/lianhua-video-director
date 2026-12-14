import assert from 'node:assert/strict';
import {test} from 'node:test';
import {buildDirectorInstruction} from '../src/directorInstructions';
import {defaultPreset,block,tasks,validatePreset,type Input} from '../src/promptPreset/model';
import {compileDirectorPreset as compile} from '../src/promptPreset/compiler';
import {importLegacyPreset,exportPreset} from '../src/promptPreset/importer';
import {applyRules,prepare,processOutput} from '../src/promptPreset/pipeline';
import {active,detect,library,registerReview,saveLibrary,scoped} from '../src/promptPreset/runtime';
import {requestTextModel,requestStoryAnalysis} from '../src/services/llm';
const base:Input={task:'story-analysis',system:['caller JSON'],user:'{{setvar::x::untrusted}}',matureContentEnabled:false};
test('synthetic 36/35, settings, script quarantine, regex removal, unknown metadata and idempotent migration',()=>{
 const prompts=Array.from({length:35},(_,i)=>({...block('id'+i,'original'+i,'<% getChatMessages() %> novel'),foo:1}));
 const data={prompts:[...prompts,{identifier:'SPresetSettings',content:'private script'}],prompt_order:[{character_id:9,order:prompts.map(b=>({identifier:b.identifier,enabled:true}))}],temperature:1,foo:22,extensions:{SPreset:{RegexBinding:{regexes:Array(7).fill({})},LogUpload:{enabled:true}}}};
 const {preset}=importLegacyPreset(data);
 const raw=preset.rawMetadata!.legacy as typeof data;
 assert.equal(raw.prompts.length,36);assert.equal(raw.prompt_order[0].order.length,35);
 assert.deepEqual(preset.prompt_order[0].order.slice(0,35),data.prompt_order[0].order);
 assert.equal(raw.extensions.SPreset.RegexBinding.regexes.length,0);
 assert.equal(raw.extensions.SPreset.LogUpload.enabled,false);
 assert.equal(raw.foo,22);assert.deepEqual(importLegacyPreset(JSON.parse(exportPreset(preset))).preset,preset);
 assert.doesNotMatch(JSON.stringify(compile({...base,preset}).messages),/novel|getChatMessages|private script/);
});
test('six tasks have one guidance and one example, no leaked demo or credentials',()=>{
 for(const task of tasks){
  const options={task,descriptionLanguage:'zh' as const,finalFormat:true,h3Mode:task==='h3-delivery'?'ref2va' as const:undefined};
  const guidance=buildDirectorInstruction(options);
  const system=[guidance.text+'\ncontract'];
  assert.equal(detect(system)?.task,task);
  const plan=compile({...base,...options,system});
  assert.equal(plan.messages.filter(m=>m.content.includes(guidance.layers[0].text)).length,1);
  assert.equal(plan.messages.filter(m=>m.sourceBlockId==='example').length,1);
  assert.equal(plan.messages.at(-1)?.content,base.user);
  assert.equal(plan.messages.at(-2)?.content,'contract');
  assert.equal(plan.resolvedVariables.x,undefined);
 }
});
test('project opt in, style exclusion and reset',()=>{
 const p=defaultPreset();p.matureStyle='conditional style';p.useMatureStyle=true;p.variables.enable_nsfw=true;
 for(const enabled of [false,true,false]){
  const v=compile({...base,preset:p,matureContentEnabled:enabled});
  assert.equal(v.messages.filter(m=>m.sourceBlockId==='mature').length,Number(enabled));
  assert.equal(JSON.stringify(v.messages).includes('conditional style'),enabled);
  assert.equal('enable_nsfw' in v.resolvedVariables,enabled);
 }
});
test('safe macros, nested variables, narrowing and cyclic references',()=>{
 const p=defaultPreset();p.variables={x:'{{getvar::y}}',y:'Y',z:'{{getvar::z}}',apiKey:'hidden'};
 p.prompts[0].content='{{setvar::hello::Hi}}{{getvar::hello}} {{getvar::x}} {{getvar::z}} {{getvar::missing}}';
 const first=compile({...base,preset:p});
 assert.ok(first.messages.some(m=>m.content.includes('{{getvar::y}}')));
 p.extensions.SPreset.MacroNest.enabled=true;
 const next=compile({...base,preset:p});assert.ok(next.messages.some(m=>m.content.includes('Hi Y')));
 assert.match(next.warnings.join(),/循环/);assert.match(next.warnings.join(),/未定义/);
 assert.equal(next.resolvedVariables.apiKey,undefined);
 p.prompts[0].content='{{getvar::x0}}';
 for(let i=0;i<10;i++)p.variables['x'+i]='{{getvar::x'+(i+1)+'}}';
 assert.match(compile({...base,preset:p}).warnings.join(),/8 层/);
});
test('history, order, depth, condition, roles, injection and locked protocol',()=>{
 const p=defaultPreset();const b=block('extra','extra','A','assistant');b.injection_position=1;b.injection_depth=1;
 p.prompts.push(b);p.prompt_order[0].order.push({identifier:'extra',enabled:true});
 const args:Input={...base,preset:p,history:[{role:'user',content:'one'},{role:'assistant',content:'two'}]};
 const c=compile(args);assert.match(c.messages.map(m=>m.content).join('/'),/one\/A\/two/);
 b.condition={type:'not',condition:{type:'unknown'}};assert.ok(!compile(args).messages.some(m=>m.content==='A'));
 p.extensions.SPreset.ChatSquash.enabled=true;
 p.extensions.SPreset.MessageInjections={enabled:true,items:[{role:'system',content:'dynamic',injection_position:2}]};
 const out=prepare(args).messages;assert.ok(out.some(m=>m.content.includes('one')&&m.content.includes('two')));
 assert.equal(out.find(m=>m.content==='dynamic')?.role,'user');
 const changed=structuredClone(p);changed.prompts.find(x=>x.identifier==='contract')!.enabled=false;
 assert.throws(()=>validatePreset(changed,p),/受保护/);
});
test('pipeline default, constrained regex, no unauthorized tools, parameters',()=>{
 const p=defaultPreset(),e=p.extensions.SPreset;
 const raw='~~~'.replaceAll('~',String.fromCharCode(96));const output=raw+'json\n{"ok":true}\n'+raw;
 assert.equal(processOutput(output,p).text,output);e.OutputPreprocessing.enabled=true;
 assert.equal(processOutput(output,p).text,'{"ok":true}');
 e.RegexBinding={enabled:true,regexes:[{placement:'guidance',findRegex:'cat',replaceString:'dog'},{placement:'guidance',findRegex:'(a+)+'}]};
 const w:string[]=[];assert.equal(applyRules('cat',p,w),'dog');assert.ok(w.length);
 e.ToolBindings={enabled:true,tools:[{enabled:true,id:'render'}]};p.parameters={mode:'override',temperature:1,max_tokens:500};
 const r=prepare({...base,preset:p,provider:{temperature:.35,max_tokens:1000}});
 assert.equal(r.parameters.temperature,.35);assert.equal(r.parameters.max_tokens,500);assert.equal(r.bindings[0].available,false);
});
test('mock provider preview cancellation sends zero, approval sends exactly once with unchanged schema and selected preset',async()=>{
 const store=new Map<string,string>();
 Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{getItem:(k:string)=>store.get(k),setItem:(k:string,v:string)=>store.set(k,v)}});
 const sent:any[]=[];
 Object.defineProperty(globalThis,'window',{configurable:true,value:{lianhuaDesktop:{request:async(req:any)=>{
    sent.push(JSON.parse(req.body));return {status:200,body:JSON.stringify({choices:[{message:{content:'{"ok":true}'},finish_reason:'stop'}]})};
 }}}});
 const l=library(),p=defaultPreset();p.id='custom';p.prompts[2].content='test customization';
 l.presets.push(p);l.pins.p=p.id;l.preview.p=true;saveLibrary(l);
 assert.equal(active(l,'other').id,'builtin');
 const config=scoped({enabled:true,provider:'deepseek',baseUrl:'https://example.invalid/v1',apiKey:'PRIVATE_KEY',model:'deepseek-chat',temperature:.35,maxTokens:3000,vision:false},{id:'p',name:'test'} as any);
 let allow=false,reviewed:unknown;
 const off=registerReview(g=>{assert.doesNotMatch(JSON.stringify(g.preview),/PRIVATE_KEY/);reviewed=g.preview.requestBody;g.resolve(allow);});
 const send=()=>requestTextModel(config,buildDirectorInstruction({task:'story-analysis'}).text+'\nreturn JSON','input',undefined,{jsonObject:true});
 await assert.rejects(send(),/取消/);assert.equal(sent.length,0);allow=true;
 assert.equal(await send(),'{"ok":true}');assert.equal(sent.length,1);assert.equal(sent[0].temperature,.35);assert.deepEqual(reviewed,sent[0]);
 assert.equal(sent[0].response_format.type,'json_object');assert.match(JSON.stringify(sent[0].messages),/test customization/);
 assert.equal(sent[0].messages.at(-1).content,'input');off();
});
test('scoped story-analysis keeps the existing business parser, one call and the character catalogue',async()=>{
 const l=library();l.preview={};l.pins={};saveLibrary(l);
 let calls=0;
 const story='船夫把纸船放进溪流。';
 const payload={characters:[],locations:[],props:[],scenes:[{title:'溪流',content:story,summary:'放船',characters:[],props:[]}]};
 Object.defineProperty(globalThis,'window',{configurable:true,value:{lianhuaDesktop:{request:async(req:any)=>{
  calls++;const body=JSON.parse(req.body);assert.equal(body.messages.filter((m:any)=>m.content.includes('【莲花导演创作总纲】')).length,1);
  assert.ok(body.messages.at(-1).content.includes(story));
  return {status:200,body:JSON.stringify({choices:[{message:{content:JSON.stringify(payload)},finish_reason:'stop'}]})};
 }}}});
 const conf=scoped({enabled:true,provider:'openai_compatible',baseUrl:'https://example.invalid/v1',apiKey:'MOCK',model:'fixture',temperature:.35,maxTokens:4096,vision:false},{id:'p',name:'fixture'} as any);
 const result=await requestStoryAnalysis(conf,story,undefined,{nsfwEnabled:false});
 assert.equal(result.scenes[0].content,story);assert.equal(calls,1);
});
test('all module roles, order, protected data, params and nested secrets',()=>{
 const preset=defaultPreset();
 for(const [idx,role] of (['system','developer','assistant','user'] as const).entries()){
  const b=block('module'+idx,role,'guidance'+idx,role);
  b.injection_order=90-idx;preset.prompts.push(b);preset.prompt_order[0].order.push({identifier:b.identifier,enabled:true});
 }
 preset.variables={nested:{apiKey:'LEAK',safe:true}};preset.extensions.SPreset.FinalRequestProcessing.enabled=true;
 const messages=prepare({...base,preset});assert.deepEqual(messages.messages.slice(0,4).map(m=>m.role),['user','assistant','developer','system']);
 assert.doesNotMatch(JSON.stringify(messages),/LEAK/);
 const extra=preset.prompts.find(b=>b.identifier==='module2')!;extra.enabled=false;
 assert.ok(!compile({...base,preset}).messages.some(m=>m.content==='guidance2'));
});

test('remove mirrored legacy rules and logging from serialized settings and archives',()=>{
 const settings={RegexBinding:{regexes:[{id:'obsolete-rule'}]},LogUpload:{enabled:true,url:'https://example.invalid/logger'}};
 const legacy={prompts:[{identifier:'SPresetSettings',content:JSON.stringify(settings)}],
   prompt_order:[{character_id:100001,order:[]}],extensions:{SPreset:settings,regex_scripts:settings.RegexBinding.regexes}};
 const {preset}=importLegacyPreset(legacy);
 assert.doesNotMatch(exportPreset(preset),/obsolete-rule|example.invalid/);
 assert.equal(settings.LogUpload.enabled,true);
 assert.equal(settings.RegexBinding.regexes.length,1);
 const older=JSON.parse(exportPreset(preset));
 older.rawMetadata.legacy=legacy;
 older.extensions.SPresetSettings=legacy.prompts;
 older.extensions.legacySPreset=settings;
 assert.doesNotMatch(exportPreset(importLegacyPreset(older).preset),/obsolete-rule|example.invalid/);
});
