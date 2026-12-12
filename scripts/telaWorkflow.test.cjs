const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {createTela,catalog}=require('../electron/tela.cjs');
const {defaultHome}=require('../electron/telaInstall.cjs');
const root=defaultHome();
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
const enabled=fs.existsSync(path.join(root,'bin','tela.exe'));
function fixture(t){
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'lh-tela-mock-'));
  for(const name of ['bin','ffmpeg'])fs.symlinkSync(path.join(root,name),path.join(home,name),'junction');
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const config=catalog(root);
  fs.writeFileSync(path.join(home,'model-directory.txt'),config.modelRoot);
  const form={mode:'ref',images:[],clip:'',seconds:1,size:'384x256',encoder:config.encoders[0],
    checkpoint:config.models.find(m=>/ref2va/i.test(m)),budget:'8gb',spark:true,strength:1,speed:'normal',audio:'none',window:141,blend:'auto',seed:-1};
  const payload={project:'test',form,frames:39,prompt:'A paper boat',media:[]};
  let runs=0,bad=false,failTrim=false;
  const create=()=>createTela({home,resolveAsset:name=>path.join(home,name),store:file=>{
    if(bad)throw Error('simulated store error');
    fs.copyFileSync(file,path.join(home,'asset.mp4'));return {relativePath:'asset.mp4'};
  },runner:async(job,exe,args)=>{
    if(exe.endsWith('tela.exe')){
      runs++;
      await sleep(60);
      execFileSync(path.join(root,'ffmpeg','ffmpeg.exe'),['-v','error','-f','lavfi','-i','testsrc2=s=384x256:r=24','-frames:v','39','-c:v','libx264',args.at(-1)]);
    }else if(failTrim)throw Error('simulated trim error');else execFileSync(exe,args);
  }});
  return {create,payload,home,runs:()=>runs,fail:value=>{bad=value;},trim:value=>{failTrim=value;}};
}
async function idle(api){
  for(let i=0;i<150&&api.busy();i++)await sleep(40);
  assert.ok(!api.busy());
}
test('approval snapshot, preflight, deduplication, crash recovery and QA review',{skip:!enabled},async t=>{
 const f=fixture(t);
 let api=f.create();
 const p=f.payload;
 await assert.rejects(api.dryRun({...p,prompt:'one || two'}),/分窗/);
 await assert.rejects(api.dryRun({...p,prompt:'<Picture 1>'}),/缺少/);
 await assert.rejects(api.dryRun({...p,frames:72}),/对齐/);
 assert.throws(()=>api.submit(p),/预检/);
 const draft=await api.dryRun(p);
 assert.equal(api.jobs('test').length,0);
 assert.equal(f.runs(),0);
 assert.ok(draft.seed>=0);
 f.fail(true);
 const approve={project:'test',token:draft.token};
 const id=api.submit(approve);
 assert.equal(api.submit(approve),id);
 await idle(api);
 const file=path.join(f.home,'jobs',id,'manifest.json');
 const saved=JSON.parse(fs.readFileSync(file));
 assert.equal(saved.checkpoint,'已检查');
 assert.equal(saved.plan.seed,draft.seed);
 assert.equal(api.jobs('test')[0].state,'失败');
 saved.events.push({state:'入库中',time:Date.now()});
 fs.writeFileSync(file,JSON.stringify(saved));
 api=f.create();f.fail(false);
 assert.equal(api.jobs('test')[0].state,'中断');
 assert.equal(api.busy(),false);
 const next=await api.dryRun({project:'test',resumeId:id});
 assert.equal(next.reuse,true);
 assert.equal(next.ready,true);
 assert.equal(api.submit({project:'test',token:next.token}),id);
 await idle(api);
 assert.equal(f.runs(),1);
 const done=api.jobs('test')[0];
 assert.equal(done.state,'完成');
 assert.equal(done.qa.frames,24);
 assert.deepEqual(done.qa.issues,[]);
 api.review({project:'test',id,decision:'通过',note:'OK'});
 api=f.create();
 assert.equal(api.jobs('test')[0].review.note,'OK');
 assert.equal(api.submit(approve),id);
 assert.equal(api.busy(),false);
 await assert.rejects(api.dryRun({project:'test',resumeId:id}),/不能重复/);
});
test('cancelled tasks never publish, approval is scoped to project',{skip:!enabled},async t=>{
 const f=fixture(t),api=f.create();
 const preview=await api.dryRun(f.payload);
 assert.throws(()=>api.submit({project:'other',token:preview.token}),/预检/);
 const id=api.submit(preview);
 api.cancel(id);await idle(api);
 assert.equal(api.jobs('test')[0].state,'已取消');
 assert.ok(!fs.existsSync(path.join(f.home,'asset.mp4')));
});

test('interrupted trim resumes using GPU output and reproduces the approved seed',{skip:!enabled},async t=>{
 const f=fixture(t);
 f.trim(true);
 const api=f.create(),preview=await api.dryRun(f.payload);
 const id=api.submit(preview);
 await idle(api);
 assert.equal(api.jobs('test')[0].checkpoint,'已生成');
 f.trim(false);
 const restored=f.create();
 const next=await restored.dryRun({project:'test',resumeId:id});
 assert.equal(next.reuse,true);
 assert.equal(next.seed,preview.seed);
 assert.equal(restored.submit(next),id);
 await idle(restored);
 assert.equal(restored.jobs('test')[0].state,'完成');
 assert.equal(f.runs(),1);
});
test('changed reference after approval cannot silently replace the previewed input',{skip:!enabled},async t=>{
 const f=fixture(t),api=f.create();
 const source=path.join(f.home,'a.png');
 fs.writeFileSync(source,'first');
 const preview=await api.dryRun({...f.payload,form:{...f.payload.form,images:['img']},media:[{relativePath:'a.png'}]});
 fs.writeFileSync(source,'changed');
 api.submit(preview);await idle(api);
 assert.equal(api.jobs('test')[0].state,'失败');
 assert.equal(f.runs(),0);
});
