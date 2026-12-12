import test from 'node:test';
import assert from 'node:assert/strict';
import {parsePreset} from '../src/directorPresets';
import {compileDirector,modelInput,runDirector,storyboardCuts,timeline} from '../src/directorRuntime';
import {telaDefaults,telaPlan} from '../src/telaPlan';
import type {Storyboard} from '../src/types';

const form={...telaDefaults(),images:['a']};
const cuts=[5,6,4].map((seconds,i)=>({source:String(i),seconds,label:String(i),text:'action '+i+' <d>speech'+i+'</d>',carry:'pose'+i}));
const brief={cuts,reference:'creative rules',direction:'slow pan',local:'private style',anchors:'<Subject 1> from <Picture 1>'};
const signal=new AbortController().signal;
test('prompt_order and disabled entries match the companion app',()=>{
  const entries=parsePreset({prompts:[{identifier:'a',name:'A',content:'one'},{identifier:'b',text:'two',enabled:false},'three',{}],
    prompt_order:[{character_id:1,order:[{identifier:'a'}]},{character_id:100001,order:[{identifier:'b',enabled:true},{identifier:'a',enabled:false}]}]});
  assert.deepEqual(entries.map(e=>[e.text,e.enabled]),[['two',true],['one',false],['three',false]]);
  for(const data of [['word'],{entries:['word']},{messages:[{text:'word'}]}])assert.equal(parsePreset(data)[0].text,'word');
});
test('current shot order, time and version are captured without mutating source',()=>{
  const b={id:'b',activeRevisionId:'r',updatedAt:14,shots:[{id:'b',startSec:3,endSec:5,prompt:'B'},{id:'a',startSec:0,endSec:3,prompt:'A'}]} as Storyboard;
  assert.deepEqual(storyboardCuts(b,'x').map(c=>[c.source,c.seconds,c.text]),[['b:r:14:a',3,'A'],['b:r:14:b',2,'B']]);
  assert.equal(b.shots[0].prompt,'B');
});
test('15s local workflow keeps private material in every window, no repeated dialogue',async()=>{
  const events:string[]=[];
  const {plan,patch}=await runDirector(brief,form,signal,e=>events.push(e.kind));
  assert.deepEqual(events,['skill','tool','tool','review']);
  assert.equal(plan.frames,362);
  assert.equal(plan.parts.length,4);
  assert.equal(plan.windows.at(-1)?.overlap,124);
  assert.ok(plan.parts.every(p=>p.includes(brief.local)&&p.includes(brief.anchors)&&!p.includes(brief.reference)));
  assert.equal(plan.parts.join('').match(/speech/g)?.length,3);
  assert.ok(plan.parts[1].includes('pose1')&&plan.parts[3].includes('pose2'));
  assert.deepEqual(telaPlan({...form,...patch}),plan);
  assert.equal(telaPlan({...form,...patch,window:0}).parts.length,1);
  assert.ok(telaPlan({...form,...patch,window:0}).parts[0].includes(brief.local));
  assert.equal(compileDirector(brief,{...form,mode:'frame'}).plan.parts[0].startsWith('integrated_multimodal_description:'),true);
});
test('only explicit reference text goes to model, tool result returns once, authored time is immutable',async()=>{
  let calls=0;
  assert.equal(modelInput(brief,141).includes(brief.local),false);
  const result=await runDirector(brief,form,signal,()=>{},async(system,input)=>{
    assert.ok(input.includes(brief.reference)&&!(system+input).includes(brief.local));
    if(!calls++)return '{"action":"preview_windows"}';
    assert.match(input,/"overlap":124/);
    return JSON.stringify({action:'compile_h3',shots:cuts.map((c,i)=>({id:i+1,text:'new '+i,carry:c.carry,seconds:80}))});
  });
  assert.equal(calls,2);
  assert.equal(result.patch.seconds,15);
  assert.ok(result.plan.parts[0].includes('new 0'));
  assert.equal(cuts[0].text.includes('new'),false);
});
test('unknown tools, model changes to order, invalid times and cancellation cannot produce review',async()=>{
  for(const response of ['{"action":"render"}','{"action":"preview_windows"}','{"action":"compile_h3","shots":[]}']){
    await assert.rejects(runDirector(brief,form,signal,()=>{},async()=>response));
  }
  const controller=new AbortController();
  await assert.rejects(runDirector(brief,form,controller.signal,()=>{},async()=>{controller.abort();return '{}';}));
  assert.throws(()=>timeline([{...cuts[0],seconds:3601}],141));
  assert.throws(()=>compileDirector({...brief,local:'a||b'},form));
});
