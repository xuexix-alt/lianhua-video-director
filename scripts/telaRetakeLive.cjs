// Explicit local GPU smoke test. Input must be the synthetic 384x256 test video.
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const {randomUUID}=require('node:crypto');
const {createTela,catalog}=require('../electron/tela.cjs');
const {defaultHome}=require('../electron/telaInstall.cjs');
const source=process.argv[2];
if(!source||!fs.existsSync(source))throw Error('Pass a synthetic 15s test video');
const root=defaultHome(),home=fs.mkdtempSync(path.join(os.tmpdir(),'lh-tela-retake-'));
console.log(home);
for(const dir of ['bin','ffmpeg','assets'])fs.symlinkSync(path.join(root,dir),path.join(home,dir),'junction');
fs.writeFileSync(path.join(home,'model-directory.txt'),catalog(root).modelRoot);
const parentId=randomUUID(),folder=path.join(home,'jobs',parentId);
fs.mkdirSync(folder,{recursive:true});
execFileSync(path.join(root,'ffmpeg','ffmpeg.exe'),['-v','error','-i',source,'-t','15','-an','-c:v','libx264','-crf','16',path.join(home,'source.mp4')]);
const form={mode:'ref',seconds:15,size:'384x256',images:[],encoder:'qwen3vl_32b_minimax_h3_int4.safetensors',budget:'8gb',spark:true,strength:1};
fs.writeFileSync(path.join(folder,'record.json'),JSON.stringify({form,state:'完成',project:'test',id:parentId,file:{relativePath:'source.mp4'},started:1}));
const api=createTela({home,resolveAsset:name=>path.join(home,name),store:file=>{
 fs.copyFileSync(file,path.join(home,'edited.mp4'));return {relativePath:'edited.mp4'};
}});
const prompt='integrated_multimodal_description:\n[Shot 1] The same red paper boat glides steadily to the right as gentle ripples spread across the lake. Locked camera.\noverall_soundscape:\nN/A\nnon_diegetic_music:\nN/A';
(async()=>{
const plan=await api.dryRun({project:'test',retake:{parentId,start:120,end:193,seed:42,prompt}});
console.log(plan.id,plan.frames,plan.windows,plan.engine.version);
const id=api.submit({project:'test',token:plan.token});
const timer=setInterval(()=>{
 if(api.busy())return;
 clearInterval(timer);
 const job=api.jobs('test').find(j=>j.id===id);
 console.log(job.state,job.log.slice(-420));
 console.log(job.qa);
 if(job.state!=='完成'||job.qa?.issues?.length)process.exitCode=1;
},1000);
})().catch(error=>{console.error(error);process.exitCode=1;});
