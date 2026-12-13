import {test} from 'node:test';
import assert from 'node:assert/strict';
import {renderArgs} from '../electron/tela.cjs';
import {validate} from '../electron/telaWorkflow.cjs';
import {telaPlan,telaDefaults} from '../src/telaPlan';
import {sceneBindings,telaDuration} from '../src/directorReferences';
import {reviewRows,fillDirections,readReview,reviewInput} from '../src/telaReview';
import {remixDraft} from '../src/videoRemix';
import {readPlans} from '../src/videoRemixModel';
import {buildOfficialH3References} from '../src/officialPrompt';
const image={type:'character',mediaType:'image',role:'character',relativePath:'local.png',referenceEntityBinding:{kind:'character',entityId:'c'}};
const project:any={id:'p',characters:[{id:'c',name:'A',assetIds:['old','off']}],locations:[],props:[],assets:[
 {...image,id:'a'},{...image,id:'b'},{...image,id:'old',referenceEntityBinding:undefined,sourceEntityId:'c'},
 {...image,id:'off',referenceEntityBinding:null},{...image,id:'lost',missing:true}],storyboards:[{id:'board',durationSec:29.7}]};
const [plan]=readPlans([{videoId:'v',cast:[{imageId:'a',source:'A'},{imageId:'b',source:'A正面',use:'front face'}],
 shots:[{from:0,seconds:15,action:'<Role 1> walks.'},{from:15,seconds:14.7,action:'<Role 2> stops.'}]}]);
const draft=remixDraft(plan,project,{} as any);
const form={...telaDefaults(),prompt:draft.prompt,images:['a','b'],clip:'v',seconds:29.7,checkpoint:'ref2va.safetensors',encoder:'encoder',seed:1};
test('one cast member with two angles remains one subject in all windows',()=>{
 const {parts}=telaPlan(form);
 assert.equal(parts.length,7);
 assert.equal(reviewRows(project,form)[1].use,'front face');
 assert.ok(parts.slice(1).every(t=>t.includes('Throughout the overlap')));
 assert.ok(parts.every(t=>t.includes('<Picture 1>')&&t.includes('<Picture 2> for front face')&&!t.includes('<Subject 2>')));
 assert.match(draft.prompt,/<Subject 1> stops/);
 const separate=structuredClone(plan);separate.cast[1].identity='separate';
 assert.match(remixDraft(separate,project,{} as any).prompt,/<Subject 2> stops/);
});
test('scene association and exact legacy provenance respect explicit unlink and scope',()=>{
 const ids=sceneBindings(project,[{characterIds:['c']} as any]);
 assert.deepEqual(ids,['a','b','old']);
 assert.deepEqual(sceneBindings(project,[{characterIds:['other']} as any]),[]);
 const refs=buildOfficialH3References({shots:[],globalReferenceAssetIds:ids} as any,project.assets);
 assert.equal(refs[0].sourceEntityId,'c');assert.match(refs[0].responsibility||'',/facial/);
 assert.equal(telaDuration({...draft,source:{storyboardId:'board'},parameters:{duration:6}},project),29.7);
 assert.equal(telaDuration(draft,project,4),4);
});
test('reference correction never changes shot text and rejects unsolicited fields',()=>{
 const rows=reviewRows(project,form);
 const prompt=fillDirections(form.prompt,rows);
 assert.equal(prompt.split('detailed_description:')[1],form.prompt.split('detailed_description:')[1]);
 assert.equal(fillDirections(prompt,rows),prompt);
 assert.match(prompt,/Same person as <Picture 2>/);
 assert.doesNotMatch(reviewInput(form,rows),/walks|local.png/);
 assert.throws(()=>readReview('{"pictures":[],"submit":true}',rows));
});
test('custom overlap is consistent in dry run, coverage and CLI parameters',()=>{
 for(const overlap of [22,39,56]){
 const f={...form,overlap,cfg:1.3,steps:8,sampler:'euler',rope:'global' as const,shift:'12/3',blend:'pin' as const};
 const {frames,parts,windows}=telaPlan(f);
 const render={form:f,frames,prompt:parts.join(' || ')};
 const args=renderArgs({home:'local',encoders:['encoder'],models:[f.checkpoint]},render,['a','b','v'],'dir');
 for(const [flag,v] of Object.entries({'--window-overlap':overlap,'--window-rope':'global','--steps':8,'--cfg':1,'--shift':'12/3','--sampler':'euler'}))
  assert.equal(args[args.indexOf(flag)+1],String(v));
 assert.equal(validate(render,[1,2,3],args,{flags:new Set(args)}),windows.length);
 assert.equal(windows[1].overlap,overlap);
 assert.equal(windows.at(-1)?.endExclusive,713);
 }
});
test('swap applies one identity to manual and automatic windows without editing the master',()=>{
 const swap={uses:['portrait','side angle'],blur:1,fix:true,skipMulti:true,denoise:0.65};
 for(const prompt of [form.prompt,'first || second']){
   const f={...form,prompt,swap};
   const {parts}=telaPlan(f);
   assert.ok(parts.every(x=>x.includes('<Picture 1> for portrait')&&x.includes('<Picture 2> for side angle')&&x.includes('<Video 1>')));
   assert.equal(f.prompt,prompt);
   assert.equal(reviewRows(project,f)[1].person,1);
 }
});
