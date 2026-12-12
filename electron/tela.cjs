const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawn,execFileSync} = require('node:child_process');
const {defaultHome} = require('./telaInstall.cjs');
const knots = {pika:'1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',turbo:'1.0,0.976744,0.947368,0.909091,0.857143,0.782609,0.666667,0.461538,0.0'};
function modelDirectory(home) {
  const config=path.join(home,'model-directory.txt');
  return fs.existsSync(config)?fs.readFileSync(config,'utf8').trim():path.join(home,'models');
}
function catalog(home) {
  const modelRoot=modelDirectory(home);
  const list = dir=>fs.existsSync(path.join(modelRoot,dir)) ? fs.readdirSync(path.join(modelRoot,dir),{recursive:true}).filter(x=>x.endsWith('.safetensors')).sort() : [];
  const loras=list('loras');
  return {home,modelRoot,version:execFileSync(path.join(home,'bin','tela.exe'),['--version'],{encoding:'utf8',windowsHide:true,timeout:5000}).trim(),
    models:list('diffusion_models'),encoders:list('text_encoders'),
    pika:loras.find(x=>/^pika_h3_flex_ref2va_v1_bf16\.safetensors$/i.test(x))||'',
    turbo:loras.find(x=>/^minimax_h3_fl2v_turbo_8step_.*\.safetensors$/i.test(x))||''};
}
function renderArgs(info,job,files,dir) {
  const {form:f,frames}=job;
  if(!info.models.includes(f.checkpoint)||!info.encoders.includes(f.encoder))throw Error('请选择本机主模型和文本编码器');
  const image=f.mode==='image';
  const modelRoot=info.modelRoot||path.join(info.home,'models');
  const args=['render','--models',modelRoot,'--checkpoint',f.checkpoint,
    '--lora','none','--vram-budget',f.budget,'--preload-codecs','off','--spark',f.spark?'on':'off','--preview','off',
    '--text-encoder',path.join(modelRoot,'text_encoders',f.encoder),
    '--prompt','@'+path.join(dir,'prompt.txt'),'--size',f.size,'--seed',String(f.seed)];
  if(f.speed!=='normal'){
    if(!knots[f.speed]||!info[f.speed]||image||(f.speed==='pika')!==(f.mode==='ref'))throw Error('当前模式缺少匹配的加速 LoRA');
    args.push('--lora',info[f.speed]+':'+Number(f.strength),'--knots',knots[f.speed],'--sampler','euler');
    if(f.speed==='turbo')args.push('--shift','6/3');
  }
  if(f.mode==='frame'){
    if(files[0])args.push('--first-frame',files[0]);
    if(files[1])args.push('--last-frame',files[1]);
  }else for(const file of files)args.push('--ref',file);
  if(!image){
    const multi=f.window>39&&frames>f.window;
    args.push('--frames',String(frames),'--audio',f.audio,'--cfg',!multi&&f.mode==='ref'&&f.clip?'1.5':'1');
    if(multi)args.push('--window-frames',String(f.window),'--window-overlap','39','--window-blend',f.blend);
  }
  return args.concat('-o',path.join(dir,image?'result.png':'result.mp4'));
}
function createTela({home=defaultHome(),resolveAsset,store}) {
  const jobs=[];
  const directory=path.join(home,'jobs');
  if(fs.existsSync(directory)){
    for(const id of fs.readdirSync(directory)){
      if(!/^[a-f0-9-]{36}$/.test(id))continue;
      try {
        const saved=JSON.parse(fs.readFileSync(path.join(directory,id,'record.json'),'utf8'));
        if(saved.id===id && saved.form)jobs.push(saved);
      }catch{/* A run without a receipt is never automatically submitted again. */}
    }
    jobs.sort((a,b)=>a.started-b.started);
  }
  const snapshot=({id,project,form,state,started,log,file})=>({id,project,form,state,started,log,file});
  let active;
  const info=()=>catalog(home);
  function execute(job,exe,args) {
    return new Promise((resolve,reject)=>{
      const child=spawn(exe,args,{cwd:home,windowsHide:true,env:{...process.env,
        PATH:[path.join(home,'bin'),path.join(home,'ffmpeg'),process.env.PATH].join(path.delimiter),
        TELA_CACHE:path.join(home,'cache'),NO_COLOR:'1'}});
      job.child=child;
      const log=data=>{
        const text=data.toString();
        try{fs.appendFileSync(path.join(job.dir,'run.log'),text);}catch{/* show live log */}
        job.log=(job.log+'\n'+text.trim()).slice(-3200);
      };
      child.stdout.on('data',log); child.stderr.on('data',log);
      child.on('error',reject);
      child.on('close',code=>{job.child=undefined;code===0&&!job.cancelled?resolve():reject(Error('进程退出 '+code));});
    });
  }
  async function pump(){
    if(active)return;
    const job=jobs.find(j=>j.state==='排队中');
    if(!job)return;
    active=job;
    const {form,dir}=job;
    const staged=[];
    try{
      job.state='加载中';
      const config=info();
      fs.mkdirSync(dir,{recursive:true});
      fs.writeFileSync(path.join(dir,'prompt.txt'),job.prompt);
      fs.writeFileSync(path.join(dir,'settings.json'),JSON.stringify({form,frames:job.frames,version:config.version},null,2));
      for(const [i,item] of job.media.entries()){
        if(job.cancelled)throw Error('已取消');
        if(item.relativePath){
          const src=resolveAsset(item.relativePath);
          const ext=path.extname(src).toLowerCase();
          if(!/^\.(png|jpg|jpeg|webp|bmp|mp4|mov|webm|m4v|mkv|avi)$/.test(ext))throw Error('参考格式不支持 '+ext);
          const file=path.join(dir,'ref'+i+ext);
          await fs.promises.copyFile(src,file);
          staged.push(file);
        }else{
          const m=/^data:image\/(png|jpeg|webp);base64,(.+)$/s.exec(item.dataUrl||'');
          if(!m)throw Error('请使用已保存到本机的参考素材');
          const file=path.join(dir,'ref'+i+'.'+m[1]);
          fs.writeFileSync(file,Buffer.from(m[2],'base64')); staged.push(file);
        }
      }
      if(job.cancelled)throw Error('已取消');
      const args=renderArgs(config,job,staged,dir);
      job.state='生成中';
      await execute(job,path.join(home,'bin','tela.exe'),args);
      let output=args.at(-1);
      if(form.mode!=='image' && job.frames/24-form.seconds>0.02){
        job.state='裁尾中';
        const cut=path.join(dir,'final.mp4');
        await execute(job,path.join(home,'ffmpeg','ffmpeg.exe'),['-hide_banner','-loglevel','error','-i',output,'-t',String(form.seconds),'-c:v','libx264','-crf','16','-c:a','aac',cut]);
        output=cut;
      }
      job.file=store(output,job.project);
      if(job.file?.relativePath){
        for(const file of new Set([output,args.at(-1)])){
          try{fs.rmSync(file,{force:true});}catch{/* keep local render if cleanup fails */}
        }
      }
      job.state='完成';
    }catch(e){job.state=job.cancelled?'已取消':'失败';job.log+='\n'+e.message;}
    finally{
      job.media=[];active=undefined;
      for(const file of staged){try{fs.rmSync(file,{force:true});}catch{/* preserve outcome */}}
      try{fs.writeFileSync(path.join(dir,'record.json'),JSON.stringify(snapshot(job)));}catch{job.log+='\n无法保存任务记录';}
      void pump();
    }
  }
  return {info,submit:payload=>{
    const id=randomUUID(),dir=path.join(home,'jobs',id);
    jobs.push({id,dir,project:payload.project,form:payload.form,prompt:payload.prompt,media:payload.media,frames:payload.frames,state:'排队中',started:Date.now(),log:''});
    void pump();return id;
  },jobs:project=>jobs.filter(j=>j.project===project).slice(-50).map(snapshot).reverse(),
  cancel:id=>{
    const job=jobs.find(j=>j.id===id);
    if(job===active && active){job.cancelled=true;job.child?.kill();}
    else if(job?.state==='排队中'){job.state='已取消';job.media=[];}
  },busy:()=>!!active};
}
module.exports={createTela,renderArgs,catalog,modelDirectory};
