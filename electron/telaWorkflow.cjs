const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {execFileSync,execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const hash=value=>createHash('sha256').update(value).digest('hex');

function save(file,data){
  const tmp=file+'.'+randomUUID()+'.tmp';
  try{
    fs.writeFileSync(tmp,JSON.stringify(data,null,2),{flush:true});
    fs.renameSync(tmp,file);
  }finally{fs.rmSync(tmp,{force:true});}
}
async function digest(file){
  const h=createHash('sha256');
  for await(const chunk of fs.createReadStream(file))h.update(chunk);
  return h.digest('hex');
}
const cache=new Map();
function capabilities(home,version){
  const exe=path.join(home,'bin','tela.exe');
  const stat=fs.statSync(exe);
  const key=[exe,version,stat.size,stat.mtimeMs].join('|');
  if(cache.has(key))return cache.get(key);
  const help=execFileSync(exe,['render','--help'],{encoding:'utf8',windowsHide:true,timeout:8000});
  const flags=new Set(help.match(/--[\w-]+/g));
  const result={version,sha256:hash(fs.readFileSync(exe)),flags};
  cache.set(key,result);
  return result;
}
function validate(render,media,args,engine,retake){
  const {form:f,frames,prompt}=render;
  const image=f.mode==='image';
  if(!['image','frame','ref'].includes(f.mode)||!['normal','pika','turbo'].includes(f.speed)||
    !['none','generate','forced'].includes(f.audio)||(f.audio==='forced'&&(f.mode!=='ref'||!f.clip))||(!image&&f.window>0&&!['auto','pin','average','warmup'].includes(f.blend))||
    !['auto','6gb','8gb','10gb','12gb'].includes(f.budget)||typeof f.spark!=='boolean'||
    !Number.isFinite(f.strength)||!Number.isInteger(f.seed)||f.seed<0||f.seed>2147483647)
    throw Error('请核对模式、显存、种子或加速参数');
  if(typeof prompt!=='string'||!prompt.trim())throw Error('缺少生成提示词');
  const compatible=image?/image/i:f.mode==='frame'?/fl2v/i:/ref2v|remix|viggle[_-]remake/i;
  if(!compatible.test(f.checkpoint))throw Error('主模型与当前参考模式不匹配');
  if(f.speed==='pika'&&(!/ref2v/i.test(f.checkpoint)||/w4a8/i.test(f.checkpoint)))throw Error('当前模型不匹配 Pika Flex');
  if(f.speed==='turbo'&&/convrot/i.test(f.checkpoint))throw Error('此 FL2V ConvRot 模型与 Turbo 权重不匹配，请选择标准模式');
  if(!retake&&(media.length!==f.images.length+Number(Boolean(f.clip))||
     (f.mode==='frame'&&(f.images.length>2||f.clip))||(image&&f.clip)))throw Error('参考数量与当前模式不符');
  const parts=prompt.split('||');
  let count=1;
  if(!image){
    if(!Number.isFinite(f.seconds)||f.seconds<0.1||f.seconds>3600||
      ![0,73,107,124,141,243,362,481].includes(f.window)||
      frames!==Math.max(22,Math.ceil((f.seconds*24-5)/17)*17+5))throw Error('时长、对齐帧数或窗宽与计划不符');
    const overlap=f.overlap??39;
    if(![22,39,56].includes(overlap)||(f.rope&&!['local','global'].includes(f.rope))||
      (f.cfg!=null&&(!Number.isFinite(f.cfg)||f.cfg<=0))||
      (f.speed==='normal'&&((f.steps!=null&&(!Number.isSafeInteger(f.steps)||f.steps<1))||
        (f.sampler&&!['lcm','euler','piflow','res_multistep','res_2s','er_sde','euler_ancestral','dpmpp_2m','dpmpp_2m_sde','dpmpp_3m_sde'].includes(f.sampler))||
        (f.shift&&!/^[1-9]\d*(?:\.\d+)?\/[1-9]\d*(?:\.\d+)?$/.test(f.shift)))))throw Error('请核对重叠帧数、采样器、步数、CFG 和 Shift');
    if(f.window&&frames>f.window)count+=Math.ceil((frames-f.window)/(f.window-overlap));
  }
  if(parts.length!==count||parts.some(p=>!p.trim()))throw Error('实际需要 '+count+' 个非空分窗提示词，当前 '+parts.length+' 个');
  for(const m of prompt.matchAll(/<(Picture|Video)\s+(\d+)>/gi)){
    if(!+m[2]||+m[2]>(m[1].toLowerCase()==='picture'?f.images.length:Number(Boolean(f.clip))))throw Error('缺少对应参考素材 '+m[0]);
  }
  for(const flag of args.filter(s=>typeof s==='string'&&s.startsWith('--'))){
    // 0.5.19 accepts --spark in real renders but omits it from the short help.
    if(!engine.flags.has(flag)&&!(flag==='--spark'&&/\b0\.5\.19\b/.test(engine.version)))throw Error('当前 Tela 未声明参数 '+flag);
  }
  return count;
}
async function references(items,dir,resolveAsset){
  return Promise.all(items.map(async(item,i)=>{
    if(item.relativePath){
      const src=resolveAsset(item.relativePath);
      const ext=path.extname(src).toLowerCase();
      if(!/^\.(png|jpg|jpeg|webp|bmp|mp4|mov|webm|m4v|mkv|avi)$/.test(ext))throw Error('参考格式不支持 '+ext);
      return {file:path.join(dir,'ref'+i+ext),name:path.basename(src),sha256:await digest(src)};
    }
    const match=/^data:image\/(png|jpeg|webp);base64,(.+)$/s.exec(item.dataUrl||'');
    if(!match)throw Error('请使用已保存到本机的参考素材');
    return {file:path.join(dir,'ref'+i+'.'+match[1]),name:'嵌入图 '+(i+1),sha256:hash(Buffer.from(match[2],'base64'))};
  }));
}
function modelFiles(config,form){
  const files=[['diffusion_models',form.checkpoint],['text_encoders',form.encoder]];
  if(form.speed!=='normal')files.push(['loras',config[form.speed]]);
  files.push(...require('./telaAdapters.cjs').adapters(config,form).files);
  return files.map(([dir,name])=>{
    const stat=fs.statSync(path.join(config.modelRoot,dir,name));
    if(!stat.size)throw Error('模型文件为空 '+name);
    return {name,bytes:stat.size,mtime:stat.mtimeMs};
  });
}
async function inspect(home,file,expected){
  const {stdout}=await run(path.join(home,'ffmpeg','ffprobe.exe'),[
    '-v','error','-show_entries','stream=codec_type,width,height,avg_frame_rate,nb_frames,duration','-of','json',file
  ],{windowsHide:true,timeout:30000});
  const streams=JSON.parse(stdout).streams;
  const v=streams.find(s=>s.codec_type==='video');
  if(!v)throw Error('未检测到视频画面');
  const [a,b]=String(v.avg_frame_rate).split('/').map(Number);
  const qa={size:v.width+'x'+v.height,frames:expected.image?1:Number(v.nb_frames),audio:streams.some(s=>s.codec_type==='audio'),
    seconds:Number(v.duration)||0,issues:[]};
  if(qa.size!==expected.size)qa.issues.push('画幅与计划不符');
  if(!expected.image){
    if(!b||a!==24*b)qa.issues.push('帧率不是 24 fps');
    if(qa.frames!==expected.frames)qa.issues.push('帧数与计划不符');
    if(Math.abs(qa.seconds-expected.frames/24)>1/24)qa.issues.push('时长与计划不符');
    if(qa.audio!==expected.audio)qa.issues.push('音轨与计划不符');
  }
  return qa;
}
module.exports={save,digest,hash,capabilities,validate,references,modelFiles,inspect};
