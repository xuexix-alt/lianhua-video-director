import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {alignTelaSize,telaSizes,telaDefaults,telaWindows,telaPlan} from '../src/telaPlan';
const {renderArgs}=createRequire(import.meta.url)('../electron/tela.cjs');
const info={home:'local',encoders:['encoder'],models:['model'],pika:'pika.safetensors',turbo:'turbo.safetensors'};
const form={...telaDefaults(),checkpoint:'model',encoder:'encoder',seconds:10};
test('tail ends at aligned frame, all frames counted once',()=>{
  for(const n of [73,141,243,362,481]){
    for(const seconds of [1,4,6,9,12,31,60,75,125]){
      const plan=telaWindows(seconds,n);
      assert.equal((plan.frames-5)%17,0);
      assert.equal(plan.windows.at(-1)?.to,seconds);
      plan.windows.forEach((w,i)=>{
        if(i){assert.equal(w.from,plan.windows[i-1].to);assert.ok(w.overlap>=39);}
        assert.ok(w.to>w.from);
      });
    }
  }
  assert.equal(telaWindows(6,141).windows[1].overlap,124);
});
test('shots and dialogue have a single owner and H3 sections survive',()=>{
  const prompt='subject_definitions:\n<Subject 1> from <Picture 1>\nsummary:\nRiver\nretention_analysis:\nKeep light\ndetailed_description:\n[Shot 1] A boat. <d>早安</d>\n[Shot 2] At 00:06.000, the wind rises.\noverall_soundscape:\nWater\nnon_diegetic_music:\nNone.';
  const {parts}=telaPlan({...form,prompt});
  assert.equal(parts.length,2);
  assert.equal(parts.join('').split('早安').length,2);
  assert.ok(parts.every(p=>p.includes('<Picture 1>')&&p.includes('non_diegetic_music:\nNone.')));
  assert.match(parts[1],/At 00:01.750, the wind rises/);
  assert.deepEqual(telaPlan({...form,prompt:'a || b'}).parts,['a','b']);
});
test('LoRA recipes, image isolation and long clip CFG',()=>{
  const args=(change:object)=>renderArgs(info,{form:{...form,...change},frames:243},['actor.png','input.mp4'],'dir');
  const ref=args({speed:'pika',clip:'v'});
  assert.ok(ref.includes('pika.safetensors:1'));assert.equal(ref[ref.indexOf('--cfg')+1],'1');
  assert.equal(ref.filter((x:string)=>x==='--ref').length,2);
  const fl=args({mode:'frame',speed:'turbo'});
  assert.ok(fl.includes('--last-frame')&&fl.includes('6/3'));
  const image=args({mode:'image'});
  assert.ok(!image.includes('--frames')&&!image.includes('--window-frames')&&!image.includes('--audio'));
});

test('Tela aligns old saved sizes and rejects invalid requests before queueing',()=>{
  for(const [old,size] of Object.entries({'768x432':'768x448','432x768':'448x768','1280x720':'1280x736','720x1280':'736x1280'})){
    assert.equal(alignTelaSize(old),size);
    assert.ok(telaSizes.includes(size));
  }
  for(const size of [...telaSizes,telaDefaults().size]){
    assert.equal(alignTelaSize(size),size);
    const args=renderArgs(info,{form:{...form,size},frames:73},[],'tmp');
    assert.equal(args[args.indexOf('--size')+1],size);
  }
  const {createTela}=createRequire(import.meta.url)('../electron/tela.cjs');
  const api=createTela({home:'unused-test-home'});
  for(const size of ['768x432','0x32','-32x64','bogus'])assert.throws(()=>api.submit({form:{size}}),/32/);
  assert.equal(api.jobs(undefined).length,0);
});
