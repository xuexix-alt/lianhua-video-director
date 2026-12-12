const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createHash}=require('node:crypto');
const {createManager,inspect}=require('../electron/telaModels.cjs');
const key='vae/minimax_h3_audio_vae_fp32.safetensors';
function fixture(n=32,value=0){
  const json=Buffer.from(JSON.stringify({latents_mean:{shape:[n],dtype:'F32',data_offsets:[0,n*4]}}));
  const length=Buffer.alloc(8);length.writeBigUInt64LE(BigInt(json.length));
  return Buffer.concat([length,json,Buffer.alloc(n*4,value)]);
}
function setup(t){
  const base=fs.mkdtempSync(path.join(os.tmpdir(),'lh-models-'));
  t.after(()=>fs.rmSync(base,{recursive:true,force:true}));
  const file=path.join(base,key);
  fs.mkdirSync(path.dirname(file));
  const state={release:fixture(),busy:false};
  const manager=createManager({root:()=>base,busy:()=>state.busy,download:async(url,{signal})=>{
    if(url.includes('/api/'))return Response.json({Data:{Files:[{Path:key,Size:state.release.length,Sha256:createHash('sha256').update(state.release).digest('hex')}]}});
    if(state.wait)return new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(signal.reason)));
    return new Response(state.body||state.release);
  }});
  return {file,state,run:async(action,id=key)=>(await manager.run({action,base,key:id}))?.rows[0]};
}
test('same size changes require digest, install and restore keep both versions',async t=>{
  const {file,state,run}=setup(t);
  const original=fixture(32,1);fs.writeFileSync(file,original);
  assert.equal((await run('check')).match,'pending');
  assert.equal((await run('verify')).match,'different');
  assert.equal((await run('install')).match,'same');
  assert.deepEqual(fs.readFileSync(file),state.release);
  assert.equal((await run('restore')).backup,true);
  assert.deepEqual(fs.readFileSync(file),original);
  assert.deepEqual(fs.readFileSync(file+'.previous'),state.release);
});
test('truncated, mismatched hash or incompatible shape never replace local file',async t=>{
  const {file,state,run}=setup(t);
  fs.writeFileSync(file,fixture().subarray(0,60));
  assert.throws(()=>inspect(file,key));
  await run('check');
  state.body=fixture(32,2);
  await assert.rejects(run('install'),/SHA/);
  state.body=fixture().subarray(0,80);
  await assert.rejects(run('install'),/长度/);
  state.body=state.release=fixture(16);await run('check');
  await assert.rejects(run('install'),/尺寸/);
  assert.equal(fs.statSync(file).size,60);
  assert.equal(fs.readdirSync(path.dirname(file)).length,1);
});
test('new machine, cancel, path and active job guards',async t=>{
  const {file,state,run}=setup(t);
  assert.equal((await run('check')).match,'missing');
  await assert.rejects(run('install','../bad'));
  state.busy=true;await assert.rejects(run('install'),/生成/);
  state.busy=false;state.wait=true;
  const pending=run('install');await run('stop');await assert.rejects(pending,/取消/);
  assert.equal(fs.existsSync(file),false);
  state.wait=false;
  assert.equal((await run('install')).match,'same');
});
