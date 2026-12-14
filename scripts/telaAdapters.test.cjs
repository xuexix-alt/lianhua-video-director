const test=require('node:test');
const assert=require('node:assert/strict');
const {renderArgs,catalog}=require('../electron/tela.cjs');
const wf=require('../electron/telaWorkflow.cjs');
const {defaultHome,installed}=require('../electron/telaInstall.cjs');
const config={home:'home',models:['ref2va','fl2va'],encoders:['text'],pika:'pika.safetensors'};
const form={mode:'ref',size:'768x448',speed:'normal',encoder:'text',checkpoint:'ref2va',budget:'8gb',spark:true,window:141,blend:'auto',audio:'none',seed:42};
const args=(patch,frames=73)=>renderArgs(config,{form:{...form,...patch},frames},[],'tmp');
const value=(a,k)=>a[a.indexOf('--'+k)+1];
test('25 steps use the standard noise table and cannot mix with acceleration',()=>{
 const a=args({standard25:true,clip:'clip',steps:3,sampler:'lcm',audio:'forced'});
 assert.equal(value(a,'knots').split(',').length,26);
 assert.equal(value(a,'sampler'),'euler');assert.ok(!a.includes('--steps'));
 assert.equal(value(a,'cfg'),'1.5');assert.equal(value(a,'audio'),'forced');
 assert.equal(value(args({standard25:true,mode:'frame',checkpoint:'fl2va'}),'shift'),'6/3');
 assert.throws(()=>args({standard25:true,speed:'pika'}));
});
test('windowed requests constrain cfg and incompatible blend modes',()=>{
 const a=args({sampler:'dpmpp_2m',cfg:1.5},243);
 assert.equal(value(a,'cfg'),'1');assert.equal(value(a,'window-blend'),'pin');
 assert.equal(value(args({sampler:'euler',blend:'average'},243),'window-blend'),'average');
});
test('reject missing or injected adapters and mixed modes',()=>{
 for(const name of ['../private','unknown','--models'])assert.throws(()=>args({loras:[{name}]}));
 assert.throws(()=>args({mode:'frame',refmods:[{name:'foo'}]}));
});
test('installed adapter flags, fingerprints and strength checks',{skip:!installed(defaultHome())},t=>{
 const info=catalog(defaultHome());
 const name=info.loras.find(x=>/character_swap/.test(x));
 if(!name||!info.refmods.length||!info.pika)return t.skip('local adapters unavailable');
 const f={...form,checkpoint:info.models.find(x=>/singularity/i.test(x)),encoder:info.encoders[0],speed:'pika',strength:1,
   loras:[{name,method:'branch',strength:0.6}],refmods:[{name:info.refmods[0],strength:0.7,copies:2}]};
 if(!f.checkpoint)return t.skip('model unavailable');
 const a=renderArgs(info,{form:f,frames:73},[],'tmp');
 assert.ok(a.some(x=>x.endsWith(':0.6:branch')));
 assert.ok(value(a,'refmod').endsWith(':0.7:2'));
 assert.equal(wf.modelFiles(info,f).length,5);
 f.refmods[0].copies=11;assert.throws(()=>renderArgs(info,{form:f,frames:73},[],'tmp'));
});

test('Viggle dedicated checkpoint requires the right inputs and a single schedule',()=>{
 const checkpoint='viggle_remake_swap_pruned_int8_convrot.safetensors';
 const c={...config,models:[checkpoint]};
 const run=(patch)=>renderArgs(c,{frames:73,form:{...form,checkpoint,images:['a'],clip:'v',cfg:1.5,steps:20,...patch}},['a.png','v.mp4'],'tmp');
 assert.throws(()=>run({clip:''}));assert.throws(()=>run({images:[]}));
 const a=run({});
 assert.equal(value(a,'remake'),'on');
 assert.equal(value(a,'cfg'),'1');
 assert.equal(value(a,'knots').split(',').length,7);
 assert.ok(!a.includes('--steps'));
});
