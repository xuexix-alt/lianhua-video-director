const fs = require('node:fs');
const path = require('node:path');
const {randomUUID} = require('node:crypto');
const {spawn,execFileSync} = require('node:child_process');
const {defaultHome} = require('./telaInstall.cjs');
const retakes=require('./telaRetake.cjs');
const {adapters,standard25,pinSamplers}=require('./telaAdapters.cjs');
const knots = {pika:'1.0,0.972973,0.923077,0.8,0.571429,0.333333,0.0',turbo:'1.0,0.976744,0.947368,0.909091,0.857143,0.782609,0.666667,0.461538,0.0'};
function modelDirectory(home) {
  const config=path.join(home,'model-directory.txt');
  return fs.existsSync(config)?fs.readFileSync(config,'utf8').trim():path.join(home,'models');
}
function catalog(home) {
  const modelRoot=modelDirectory(home);
  const list = dir=>fs.existsSync(path.join(modelRoot,dir)) ? fs.readdirSync(path.join(modelRoot,dir),{recursive:true}).filter(x=>/\.safetensors$/i.test(x)).sort() : [];
  const loras=list('loras');
  return {home,modelRoot,version:execFileSync(path.join(home,'bin','tela.exe'),['--version'],{encoding:'utf8',windowsHide:true,timeout:20000}).trim(),
    loras,refmods:list('refmods'),models:list('diffusion_models'),encoders:list('text_encoders'),
    pika:loras.find(x=>/^pika_h3_flex_ref2va_v1_bf16\.safetensors$/i.test(x))||'',
    turbo:loras.find(x=>/^minimax_h3_fl2v_turbo_8step_.*\.safetensors$/i.test(x))||''};
}
function checkSize(size){
  if(typeof size!=='string'||!/^\d{1,5}x\d{1,5}$/.test(size)||size.split('x').some(n=>Number(n)<=0||Number(n)%32!==0))
    throw Error('Tela 输出宽高必须是 32 的正整数倍，请选择 768×448 或 1024×576 等尺寸。');
}
function renderArgs(info,job,files,dir) {
  checkSize(job.form.size);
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
  const remake=/viggle[_-]remake/i.test(f.checkpoint);
  if(remake){
    if(f.mode!=='ref'||!f.clip||f.standard25||f.speed!=='normal')throw Error('Viggle Remake 需要参考视频与专用采样方案');
    if(/remake[_-]swap/i.test(f.checkpoint)&&!f.images.length&&!f.refmods?.length)throw Error('Viggle 换人需要人物图或 RefMod');
    args.push('--remake','on','--keyframe-until','0.9','--sampler','euler','--knots','1.0,0.990476,0.965243,0.923077,0.8,0.631579,0.0');
  }
  args.push(...adapters(info,f).args);
  if(f.standard25){
    if(image||f.speed!=='normal')throw Error('标准 25 步不能与加速预设并用');
    args.push('--knots',standard25,'--sampler','euler');
    if(f.mode==='frame')args.push('--shift','6/3');
  }
  if(f.mode==='frame'){
    if(files[0])args.push('--first-frame',files[0]);
    if(files[1])args.push('--last-frame',files[1]);
  }else for(const file of swap.guide(f,files,dir))args.push('--ref',file);
  if(!image){
    const multi=f.window>39&&frames>f.window;
    args.push('--frames',String(frames),'--audio',f.audio,'--cfg',String(multi||remake?1:f.cfg??(f.mode==='ref'&&f.clip?1.5:1)));
    if(!remake&&f.speed==='normal'&&!f.standard25){
      if(f.steps!=null)args.push('--steps',String(f.steps));
      if(f.sampler)args.push('--sampler',f.sampler);
      if(f.shift)args.push('--shift',f.shift);
    }
    if(multi){
      args.push('--window-frames',String(f.window),'--window-overlap',String(f.overlap??39),'--window-blend',!remake&&f.speed==='normal'&&!f.standard25&&pinSamplers.includes(f.sampler)?'pin':f.blend);
      if(f.rope)args.push('--window-rope',f.rope);
    }
  }
  return args.concat('-o',path.join(dir,image?'result.png':'result.mp4'));
}
const swap=require('./telaSwap.cjs');
const wf=require('./telaWorkflow.cjs');
const {randomInt}=require('node:crypto');
function createTela({home=defaultHome(),resolveAsset,store,runner}) {
  const jobs=[],pending=new Map();
  const directory=path.join(home,'jobs');
  const info=()=>catalog(home);
  let active;
  const snapshot=({id,project,form,state,started,log,file,retake,qa,review,manifest})=>({
    id,project,form,state,started,log,file,retake,qa,review,
    original:manifest?.original,fixNote:manifest?.fixNote,
    checkpoint:manifest?.checkpoint,events:manifest?.events.slice(-12),
    recoverable:!!manifest&&['中断','失败'].includes(state)&&!file,
  });
  function persist(job,state){
    job.state=state;
    job.manifest.events.push({state,time:Date.now()});
    wf.save(path.join(job.dir,'manifest.json'),job.manifest);
    wf.save(path.join(job.dir,'record.json'),snapshot(job));
  }
  if(fs.existsSync(directory)){
    for(const id of fs.readdirSync(directory)){
      if(!/^[a-f0-9-]{36}$/.test(id))continue;
      const dir=path.join(directory,id);
      try {
        const read=name=>JSON.parse(fs.readFileSync(path.join(dir,name),'utf8'));
        const manifest=fs.existsSync(path.join(dir,'manifest.json'))?read('manifest.json'):undefined;
        const saved=fs.existsSync(path.join(dir,'record.json'))?read('record.json'):manifest?.initial;
        if(saved?.id!==id||!saved.form)continue;
        const job={...saved,dir,manifest};
        if(manifest){
          job.state=manifest.events.at(-1)?.state||'中断';
          if(manifest.file)Object.assign(job,{file:manifest.file,qa:manifest.qa,review:manifest.review,state:'完成'});
          else if(!['失败','已取消','中断'].includes(job.state))persist(job,'中断');
        }
        jobs.push(job);
      }catch{/* An unreadable record must never submit a job. */}
    }
    jobs.sort((a,b)=>a.started-b.started);
  }
  function find(id,project){
    const job=jobs.find(j=>j.id===id&&j.project===project);
    if(!job)throw Error('未找到本项目任务');
    return job;
  }
  async function dryRun(input){
    const {project,resumeId}=input;
    if(typeof project!=='string'||!project)throw Error('缺少项目');
    const prior=resumeId?find(resumeId,project):undefined;
    if(prior&&!snapshot(prior).recoverable)throw Error('该任务不能重复恢复');
    for(const [k,p] of pending)if(p.until<Date.now()||p.project===project)pending.delete(k);
    if(prior?.manifest.pid){
      try{process.kill(prior.manifest.pid,0);throw Error('原任务进程仍在运行，请稍后检查');}
      catch(e){if(e.code!=='ESRCH')throw e;}
    }
    const id=prior?.id||randomUUID(),dir=path.join(directory,id);
    const payload=prior?JSON.parse(fs.readFileSync(path.join(dir,'request.json'),'utf8')):structuredClone(input);
    if(prior?.manifest.outputHash){
      // A verified output can be imported without its former models or source media.
      const {plan,outputHash}=prior.manifest;
      const file=path.join(dir,prior.manifest.fixed?(plan.frames>plan.expected.frames?'fixed-final.mp4':'fixed.mp4'):plan.expected.image?'result.png':plan.retake?'retake.mp4':
        plan.frames>plan.expected.frames?'final.mp4':'result.mp4');
      if(fs.existsSync(file)&&await wf.digest(file)===outputHash){
        const token=randomUUID();
        pending.set(token,{id,dir,project,prior,plan,payload,files:[],ready:file,until:Date.now()+900000});
        return {...structuredClone(plan),token,reuse:true,resume:true,ready:true};
      }
    }
    const config=info(),engine=wf.capabilities(home,config.version);
    let render=payload,source,retake=payload.retake;
    if(retake){
      const parent=find(retake.parentId,project);
      render=retakes.retakeSpec(retake,parent,project,config);
      source=resolveAsset(parent.file.relativePath);
      payload.form=parent.form;
      payload.media=[];
    }
    const image=render.form.mode==='image';
    if(render.form.seed===-1)render.form.seed=randomInt(0,2147483647);
    if(retake)retake.seed=render.form.seed;
    const refs=await wf.references(payload.media,dir,resolveAsset);
    const files=retake?['first.png','last.png'].map(f=>path.join(dir,f)):refs.map(r=>r.file);
    const args=renderArgs(config,render,files,dir);
    const windows=wf.validate(render,payload.media,args,engine,retake);
    const swapPlan=swap.facePlan(home,dir,render,files,args,windows,engine);
    await swap.checkPython(swapPlan);
    const raw=args.at(-1);
    const expected={image,size:payload.form.size,frames:image?1:Math.round(payload.form.seconds*24),audio:!image&&payload.form.audio!=='none'};
    if(retake)expected.audio=(await retakes.probe(home,source)).audio;
    const plan={version:1,id,project,swap:swapPlan,engine:{version:engine.version,sha256:engine.sha256},
      models:wf.modelFiles(config,render.form),args,windows,expected,frames:image?1:render.frames,seed:render.form.seed,
      prompt:render.prompt,promptHash:wf.hash(render.prompt),refs,retake,
      sourceHash:source?await wf.digest(source):undefined,ranges:payload.form.director?.ranges};
    const fingerprint=wf.hash(JSON.stringify(plan));
    if(prior&&prior.manifest.fingerprint!==fingerprint)throw Error('引擎、参考或模型已变化，请复用参数新建预检');
    let reuse=false;
    if(prior&&fs.existsSync(raw)){
      const qa=await wf.inspect(home,raw,{...expected,frames:plan.frames,audio:!image&&render.form.audio!=='none'}).catch(()=>null);
      reuse=!!qa&&!qa.issues.length;
      if(reuse&&prior.manifest.rawHash&&prior.manifest.rawHash!==await wf.digest(raw))throw Error('生成文件已变化，无法继续入库');
    }
    if(prior?.manifest.rawHash&&!reuse)throw Error('已生成的文件缺失或损坏，请复用参数新建任务');
    const token=randomUUID();
    pending.set(token,{id,dir,payload,plan,project,prior,render,source,files,fingerprint,reuse,until:Date.now()+900000});
    return {...structuredClone(plan),token,reuse,resume:!!prior};
  }
  function submit({token,project,form}){
    if(form)checkSize(form.size);
    const existing=jobs.find(j=>j.project===project&&j.manifest?.approvals.includes(token));
    if(existing)return existing.id;
    const p=pending.get(token);
    if(!p||p.project!==project||p.until<Date.now())throw Error('请重新预检并确认任务');
    pending.delete(token);
    const {id,dir,payload,plan,prior,fingerprint}=p;
    if(prior&&!snapshot(prior).recoverable)throw Error('任务已恢复');
    const initial={id,project,form:payload.form,retake:payload.retake,started:Date.now(),log:''};
    const job=prior||{...initial,dir,manifest:{plan,initial,fingerprint,approvals:[],events:[],checkpoint:'已确认'}};
    fs.mkdirSync(dir,{recursive:true});
    wf.save(path.join(dir,'request.json'),payload);
    job.manifest.approvals.push(token);
    job.work=p;
    persist(job,'排队中');
    if(!prior)jobs.push(job);
    void pump();
    return id;
  }
  function execute(job,exe,args) {
    if(job.cancelled)throw Error('已取消');
    if(runner)return runner(job,exe,args);
    let tail='';
    return new Promise((resolve,reject)=>{
      const child=spawn(exe,args,{cwd:home,windowsHide:true,env:{...process.env,
        PATH:[path.join(home,'bin'),path.join(home,'ffmpeg'),process.env.PATH].join(path.delimiter),
        TELA_CACHE:path.join(home,'cache'),NO_COLOR:'1'}});
      job.child=child;
      const log=data=>{
        const text=data.toString();tail=(tail+text).slice(-400);
        try{fs.appendFileSync(path.join(job.dir,'run.log'),text);}catch{/* live log only */}
        job.log=(job.log+'\n'+text.trim()).slice(-3200);
      };
      child.stdout.on('data',log);child.stderr.on('data',log);
      child.on('error',reject);
      child.on('close',code=>{
        job.child=undefined;delete job.manifest.pid;
        code===0&&!job.cancelled?resolve():reject(Error('进程退出 '+code+(exe===job.work?.plan.swap?.python?' · '+tail.trim().split('\n').at(-1):'')));
      });
      job.manifest.pid=child.pid;
      try{wf.save(path.join(job.dir,'manifest.json'),job.manifest);}catch(e){child.kill();reject(e);}
    });
  }
  async function pump(){
    if(active)return;
    const job=jobs.find(j=>j.state==='排队中'&&j.work);
    if(!job)return;
    active=job;
    const {dir,manifest}=job;
    const {plan,render,files,payload,source,reuse}=job.work;
    const ffmpeg=args=>execute(job,path.join(home,'ffmpeg','ffmpeg.exe'),['-y',...args]);
    const raw=plan.args.at(-1);
    const face=plan.swap;
    const launch=(exe,args)=>execute(job,exe,args);
    const publish=output=>{
      if(job.cancelled)throw Error('已取消');
      persist(job,'入库中');
      job.file=manifest.file=manifest.original&&!manifest.fixed?manifest.original:store(output,job.project);
      manifest.checkpoint='已入库';
      persist(job,'完成');
      if(job.file?.relativePath){
        for(const file of new Set([output,path.join(dir,plan.expected.image?'result.png':'result.mp4'),path.join(dir,'request.json')])){
          try{fs.rmSync(file,{force:true});}catch{/* keep recoverable copy */}
        }
      }
    };
    try{
      if(job.work.ready){
        if(await wf.digest(job.work.ready)!==manifest.outputHash)throw Error('待入库文件已变化');
        job.qa=manifest.qa;
        publish(job.work.ready);
        return;
      }
      persist(job,'加载中');
      if(source&&await wf.digest(source)!==plan.sourceHash)throw Error('原片已变化，请重新预检');
      fs.writeFileSync(path.join(dir,'prompt.txt'),plan.prompt);
      wf.save(path.join(dir,'settings.json'),{form:render.form,frames:plan.frames,version:plan.engine.version,retake:job.retake});
      let meta;
      if(!reuse||face?.fix){
        const config=info();
        if(face&&JSON.stringify(swap.facePlan(home,dir,render,files,plan.args,plan.windows,wf.capabilities(home,config.version)))!==JSON.stringify(face))
          throw Error('人脸处理配置已变化，请重新预检');
        if(wf.capabilities(home,config.version).sha256!==plan.engine.sha256||
          JSON.stringify(wf.modelFiles(config,render.form))!==JSON.stringify(plan.models)||
          JSON.stringify(renderArgs(config,render,files,dir))!==JSON.stringify(plan.args))throw Error('预检后配置发生变化，请重新确认');
        if(source){
          persist(job,'提取边界帧');
          meta=(await retakes.anchors(home,source,dir,job.retake,ffmpeg)).meta;
        }
        for(const [i,item] of payload.media.entries()){
          if(job.cancelled)throw Error('已取消');
          if(item.relativePath)await fs.promises.copyFile(resolveAsset(item.relativePath),files[i]);
          else await fs.promises.writeFile(files[i],Buffer.from(item.dataUrl.split(',')[1],'base64'));
          if(await wf.digest(files[i])!==plan.refs[i].sha256)throw Error('参考文件已变化，请重新预检');
        }
      }
      if(!reuse){
        if(face?.blur){
          persist(job,'弱化原脸');
          await swap.detect(face,dir,files.at(-1),false,launch,ffmpeg);
        }
        if(fs.existsSync(raw))fs.renameSync(raw,path.join(dir,'partial-'+randomUUID()+path.extname(raw)));
        persist(job,'生成中');
        await execute(job,path.join(home,'bin','tela.exe'),plan.args);
      }
      const rawHash=await wf.digest(raw);
      if(reuse&&manifest.rawHash&&manifest.rawHash!==rawHash)throw Error('中间文件已变化');
      manifest.rawHash=rawHash;
      manifest.checkpoint='已生成';
      persist(job,'核对输出');
      let output=raw;
      if(job.retake){
        persist(job,'合成新版本');
        output=path.join(dir,'retake.mp4');
        await retakes.splice(home,source,raw,output,job.retake,meta||await retakes.probe(home,source),ffmpeg);
      }else if(!plan.expected.image&&plan.frames>plan.expected.frames){
        persist(job,'裁尾中');
        output=path.join(dir,'final.mp4');
        await ffmpeg(['-hide_banner','-loglevel','error','-i',raw,'-t',String(plan.expected.frames/24),'-c:v','libx264','-crf','16','-c:a','aac',output]);
      }
      persist(job,'检查成片');
      job.qa=manifest.qa=await wf.inspect(home,output,plan.expected);
      if(job.cancelled)throw Error('已取消');
      if(face?.fix){
        if(job.qa.issues.length)throw Error('首版未通过技术检查，已停止修复');
        manifest.original??=store(output,job.project);
        manifest.fixed=false;
        const [,,,,prompt,fixed,final]=swap.paths(dir);
        try{
          persist(job,'制作面部遮罩');
          await swap.detect(face,dir,raw,true,launch,ffmpeg);
          fs.writeFileSync(prompt,face.prompt);
          fs.rmSync(fixed,{force:true});
          persist(job,'面部修复');
          await launch(path.join(home,'bin','tela.exe'),face.args);
          const repaired=plan.frames>plan.expected.frames?final:fixed;
          if(repaired!==fixed)await ffmpeg(['-v','error','-i',fixed,'-t',String(plan.expected.frames/24),'-c:v','libx264','-crf','16','-c:a','aac',final]);
          const qa=await wf.inspect(home,repaired,plan.expected);
          if(qa.issues.length)throw Error(qa.issues.join('、'));
          output=repaired;job.qa=manifest.qa=qa;
          manifest.fixed=true;manifest.fixNote='已修复，保留首版';
        }catch(error){
          if(job.cancelled)throw error;
          manifest.fixNote='面部修复未完成，已保留首版 · '+error.message;
        }
      }
      manifest.checkpoint='已检查';
      manifest.outputHash=await wf.digest(output);
      publish(output);
    }catch(e){
      job.log=(job.log+'\n'+e.message).slice(-3200);
      try{persist(job,job.file?'完成':job.cancelled?'已取消':'失败');}catch{job.log+='\n无法保存任务记录';}
    }finally{
      if(face)for(const file of swap.paths(dir)){
        if(!job.file&&manifest.fixed&&manifest.outputHash&&file===(plan.frames>plan.expected.frames?swap.paths(dir)[6]:swap.paths(dir)[5]))continue;
        try{fs.rmSync(file,{force:true});}catch{/* best effort */}
      }
      for(const file of files){try{fs.rmSync(file,{force:true});}catch{/* preserve outcome */}}
      delete job.work;
      active=undefined;
      void pump();
    }
  }
  return {info,dryRun,submit,
    jobs:project=>jobs.filter(j=>j.project===project).slice(-50).map(snapshot).reverse(),
    review:({project,id,decision,note})=>{
      const job=find(id,project);
      if(!job.file||!['通过','需返工'].includes(decision))throw Error('请选择已完成的版本');
      job.review={decision,note:String(note||''),at:Date.now()};
      if(job.manifest){
        job.manifest.review=job.review;
        (job.manifest.reviews??=[]).push(job.review);
        persist(job,'完成');
      }else wf.save(path.join(job.dir,'record.json'),snapshot(job));
      return job.review;
    },
    details:({project,id})=>find(id,project).manifest?.plan,
    cancel:id=>{
      const job=jobs.find(j=>j.id===id);
      if(!job)return;
      if(job===active){job.cancelled=true;job.child?.kill();persist(job,'已取消');}
      else if(job.state==='排队中'||job.state==='中断'){delete job.work;persist(job,'已取消');}
    },busy:()=>!!active};
}
module.exports={createTela,renderArgs,catalog,modelDirectory};
