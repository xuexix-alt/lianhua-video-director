const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {anchors,splice,retakeSpec}=require('../electron/telaRetake.cjs');
const {defaultHome}=require('../electron/telaInstall.cjs');
const home=process.env.TELA_TEST_HOME||defaultHome();
const ff=path.join(home,'ffmpeg','ffmpeg.exe');
const run=args=>execFileSync(ff,args,{windowsHide:true,maxBuffer:16*1024*1024});
const parent={project:'x',state:'完成',form:{mode:'ref',seconds:3,encoder:'h3'},file:{relativePath:'a'}};
const info={models:['fl2va_int8'],encoders:['h3']};
const range={start:12,end:47,seed:-1,prompt:'A paper boat'};
test('retake is project-scoped and uses a single FL2V render',()=>{
 const spec=retakeSpec(range,parent,'x',info);
 assert.equal(spec.form.mode,'frame');
 assert.equal(spec.form.window,0);
 assert.equal(spec.frames,39);
 assert.throws(()=>retakeSpec(range,parent,'y',info));
 assert.throws(()=>retakeSpec({...range,end:85},parent,'x',info));
 assert.throws(()=>retakeSpec({...range,start:1.1},parent,'x',info));
});
test('decoded head, tail, anchor frames and encoded audio are preserved',{skip:!fs.existsSync(ff)},async t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'lh-retake-'));
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
 const src=path.join(dir,'source.mp4'),mid=path.join(dir,'middle.mp4');
 run(['-v','error','-f','lavfi','-i','testsrc2=s=128x96:r=24:d=3','-f','lavfi','-i','sine=d=3','-c:v','libx264','-c:a','aac',src]);
 run(['-v','error','-f','lavfi','-i','color=blue:s=128x96:r=24:d=2','-c:v','libx264',mid]);
 const raw=f=>run(['-v','error','-i',f,'-map','0:v','-f','rawvideo','-']);
 const audio=f=>run(['-v','error','-i',f,'-map','0:a','-c:a','copy','-f','adts','-']);
 const before=raw(src),stride=128*96*1.5;
 for(const [start,end] of [[12,47],[0,24],[55,72]]){
   const sub=path.join(dir,String(start));fs.mkdirSync(sub);
   const {meta,files}=await anchors(home,src,sub,{start,end},run);
   assert.ok(files.every(f=>fs.statSync(f).size>0));
   const out=path.join(sub,'out.mp4');
   await splice(home,src,mid,out,{start,end},meta,run);
   const after=raw(out);
   assert.equal(after.length,before.length);
   assert.ok(after.subarray(0,(start+1)*stride).equals(before.subarray(0,(start+1)*stride)));
   assert.ok(after.subarray((end-1)*stride).equals(before.subarray((end-1)*stride)));
   assert.ok(!after.equals(before));
   assert.ok(audio(src).equals(audio(out)));
 }
});
