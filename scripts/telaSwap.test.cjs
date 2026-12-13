const test=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {createTela,catalog}=require('../electron/tela.cjs');
const {defaultHome,installed}=require('../electron/telaInstall.cjs');
const {facePlan}=require('../electron/telaSwap.cjs');
const {execFileSync}=require('node:child_process');
const original=defaultHome();
test('invalid swap settings cannot enter the queue',()=>{
 const form={mode:'ref',images:['a'],clip:'v',swap:{fix:false,blur:0,denoise:.65,uses:['invalid || instructions']}};
 const check=()=>facePlan('','',{form},['a.png','v.mp4'],[],1,{});
 assert.throws(check,/用途/);
 form.swap.uses=['face'];form.swap.blur=4;assert.throws(check,/强度/);
 form.swap.blur=0;form.clip='';assert.throws(check,/单人/);
});
test('swap approval, two render stages, fallback and cleanup',{skip:!installed(original)},async t=>{
 const config=catalog(original);
 const checkpoint=config.models.find(m=>/singularity/i.test(m));
 if(!checkpoint||!fs.existsSync(path.join(original,'assets/face/face_detection_yunet_2023mar.onnx')))return t.skip('local model unavailable');
 const home=fs.mkdtempSync(path.join(os.tmpdir(),'lh-swap-'));
 t.after(()=>fs.rmSync(home,{force:true,recursive:true}));
 for(const dir of ['assets','bin','ffmpeg'])fs.symlinkSync(path.join(original,dir),path.join(home,dir),'junction');
 fs.writeFileSync(path.join(home,'model-directory.txt'),config.modelRoot);
 const asset=name=>path.join(home,name);
 for(const name of ['photo.png','guide.mp4'])fs.writeFileSync(asset(name),'synthetic fixture');
 const form={mode:'ref',images:['a'],clip:'v',seconds:1,size:'384x256',encoder:config.encoders[0],checkpoint,
   budget:'8gb',spark:true,strength:1,speed:'normal',audio:'none',window:141,blend:'pin',seed:42,
   swap:{fix:true,blur:2,denoise:.65,uses:['face'],skipMulti:true}};
 const request={project:'test',form,frames:39,prompt:'<Picture 1> <Video 1>',media:[{relativePath:'photo.png'},{relativePath:'guide.mp4'}]};
 let calls=0,saved=0,fail=false;
 const api=createTela({home,resolveAsset:asset,store:file=>{
   const relativePath='save-'+(++saved)+'.mp4';fs.copyFileSync(file,asset(relativePath));return {relativePath};
 },runner:async(job,exe,args)=>{
   if(exe.endsWith('tela.exe')){
     calls++;
     if(fail&&args.includes('--facefix'))throw Error('injected failure');
     execFileSync(path.join(home,'ffmpeg','ffmpeg.exe'),['-v','error','-f','lavfi','-i','testsrc2=s=384x256:r=24','-frames:v','39','-c:v','libx264',args.at(-1)]);
   }else if(exe.endsWith('ffmpeg.exe')&&args.at(-1).endsWith('final.mp4'))execFileSync(exe,args);
   else if(exe.endsWith('ffmpeg.exe'))fs.writeFileSync(args.at(-1),'fixture');
 }});
 for(const fallback of [false,true]){
   fail=fallback;
   const p=await api.dryRun(request);
   assert.ok(p.args.includes(path.join(home,'jobs',p.id,'motion.mp4')));
   assert.ok(p.swap.args.includes('--facefix'));
   assert.equal(p.swap.args.filter(x=>x==='--ref').length,1);
   assert.ok(!p.swap.args.includes(path.join(home,'jobs',p.id,'motion.mp4')));
   api.submit({project:'test',token:p.token});
   for(let i=0;i<300&&api.busy();i++)await new Promise(r=>setTimeout(r,40));
   const job=api.jobs('test').find(j=>j.id===p.id);
   assert.equal(job.state,'完成',job.log);
   assert.equal(job.file.relativePath===job.original.relativePath,fallback);
   assert.equal(fs.existsSync(path.join(home,'jobs',p.id,'motion.mp4')),false);
 }
 assert.equal(calls,4);assert.equal(saved,3);
 assert.equal(fs.readFileSync(asset('guide.mp4'),'utf8'),'synthetic fixture');
});
