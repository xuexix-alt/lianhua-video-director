const fs=require('node:fs');
const path=require('node:path');
const {createHash,randomUUID}=require('node:crypto');
const {pipeline}=require('node:stream/promises');
const {Writable}=require('node:stream');

const host='https://www.modelscope.cn';
const video='Comfy-Org/MiniMax-H3',image='Comfy-Org/MiniMax-H3-Image',viggle='Viggle/Viggle-Remake';
const sources={
  'diffusion_models/viggle_remake_swap_pruned_int8_convrot':viggle,
  'diffusion_models/viggle_remake_edit_pruned_int8_convrot':viggle,
  'diffusion_models/minimax_h3_ref2va_pruned_bf16':video,
  'diffusion_models/minimax_h3_fl2va_pruned_bf16':video,
  'loras/minimax_h3_fl2v_turbo_8step_v1.0_comfyui_bf16':video,
  'text_encoders/qwen3vl_32b_minimax_h3_bf16':video,
  'vae/minimax_h3_video_vae_fp16':video,
  'diffusion_models/minimax_h3_ref2va_pruned_int8_convrot':video,
  'diffusion_models/minimax_h3_fl2va_pruned_int8_convrot':video,
  'diffusion_models/minimax_h3_image_pruned_int8_convrot':image,
  'diffusion_models/minimax_h3_image_pruned_bf16':image,
  'text_encoders/qwen3vl_32b_minimax_h3_int8_convrot':video,
  'vae/minimax_h3_video_vae_int8_convrot':video,
  'vae/minimax_h3_audio_vae_fp32':video,
  'vae/minimax_h3_image_vae_fp16':image,
  'loras/pika_h3_flex_ref2va_v1_bf16':video,
};
const known=new Map(Object.entries(sources).map(([key,repo])=>[key+'.safetensors',repo]));
const bytes={I8:1,U8:1,BOOL:1,F8_E4M3:1,F8_E5M2:1,F16:2,BF16:2,I16:2,U16:2,F32:4,I32:4,U32:4,F64:8,I64:8,U64:8};
function inspect(file,key){
  const fd=fs.openSync(file,'r');
  try{
    const size=fs.fstatSync(fd).size;
    const read=n=>{
      const b=Buffer.alloc(n);
      if(fs.readSync(fd,b,0,n)!==n)throw Error('文件不完整');
      return b;
    };
    const len=Number(read(8).readBigUInt64LE());
    if(len<2||len>64*1024*1024||len+8>size)throw Error('文件头异常或下载不完整');
    const header=JSON.parse(read(len).toString());
    delete header.__metadata__;
    const keys=Object.keys(header);
    let end=0;
    for(const t of Object.values(header).sort((a,b)=>a.data_offsets[0]-b.data_offsets[0]||a.data_offsets[1]-b.data_offsets[1])){
      const [a,b]=t.data_offsets;
      if(a!==end||!Number.isSafeInteger(b)||!t.shape.every(v=>Number.isSafeInteger(v)&&v>=0)||
        b-a!==t.shape.reduce((n,x)=>n*x,bytes[t.dtype]))throw Error('张量尺寸、格式或偏移异常');
      end=b;
    }
    if(!end||end+8+len!==size)throw Error('文件大小与张量声明不符');
    let tensor,expected;
    if(key.startsWith('diffusion_models/')){
      tensor=header[keys.find(k=>/(^|\.)blocks\.0\.attn\.qkv_proj\.weight$/.test(k))];
      expected='21504×5376';
    }else if(key.startsWith('text_encoders/')){
      tensor=header['model.embed_tokens.weight'];expected='151936×5120';
    }else if(key.startsWith('vae/')){
      tensor=header[key.includes('audio')?'latents_mean':'decoder.mask_token'];
      expected=key.includes('audio')?'32':key.includes('image')?'1×1×1024':'1×1×2048';
    }else if(key.startsWith('loras/')){
      tensor=header[keys.find(k=>k.endsWith('blocks.0.attn.out_proj.lora_A.weight'))];
      expected=key.includes('pika')?'128×7168':tensor?.shape[0]+'×7168';
    }else return {spec:'文件结构完整'};
    if(!tensor)throw Error('未识别 H3 关键张量');
    const shape=tensor.shape.join('×');
    const spec=tensor.dtype+' · '+shape;
    if(shape!==expected)return {spec,warning:shape==='21504×2688'?'打包权重曾出现尺寸冲突，建议改用 INT8':'预期尺寸 '+expected+'，请检查模型版本'};
    return {spec};
  }finally{fs.closeSync(fd);}
}
const signature=file=>{const s=fs.statSync(file);return [s.size,s.mtimeMs,s.ctimeMs,s.ino].join(':');};
function free(dir){
  while(!fs.existsSync(dir)&&dir!==path.dirname(dir))dir=path.dirname(dir);
  const stat=fs.statfsSync(fs.realpathSync(dir));
  return stat.bavail*stat.bsize;
}
function createManager({root,busy,download}){
  let remote=new Map(), progress='',controller,checked='',notice='';
  const cache=new Map(),hashes=new Map();
  function describe(file,key){
    try{
      const stamp=signature(file);
      if(cache.get(file)?.stamp!==stamp)cache.set(file,{stamp,result:inspect(file,key)});
      return cache.get(file).result;
    }catch(e){return {warning:e instanceof SyntaxError?'文件头无法解析':e.message};}
  }
  function list(){
    const base=root(),keys=new Set(known.keys());
    for(const dir of ['diffusion_models','text_encoders','vae','loras','refmods']){
      const folder=path.join(base,dir);
      if(!fs.existsSync(folder))continue;
      for(const name of fs.readdirSync(folder,{recursive:true})){
        if(/\.safetensors$/i.test(name)&&(/h3|singularity|viggle_remake/i.test(name)||dir==='refmods'||dir==='loras'))
          keys.add(dir+'/'+name.replaceAll('\\','/'));
      }
    }
    const rows=[];
    for(const key of keys){
      const file=path.join(base,key),meta=remote.get(key);
      const local=fs.existsSync(file),size=local?fs.statSync(file).size:0;
      const backup=known.has(key)&&fs.existsSync(file+'.previous');
      if(!local&&!meta&&!backup)continue;
      const record=hashes.get(file);
      const sha=local&&record?.stamp===signature(file)?record.sha:'';
      rows.push({key,local,size,backup,managed:known.has(key),...(local?describe(file,key):{}),
        ...(meta?{total:meta.size,free:free(path.dirname(file)),match:!local?'missing':size!==meta.size?'different':!sha?'pending':sha===meta.sha?'same':'different'}:{})});
    }
    return {rows,checked,notice,base};
  }
  async function check(signal){
    progress='正在查询 ModelScope 的视频和生图仓库…';
    const next=new Map(),errors=[];
    await Promise.all([video,image,viggle].map(async repo=>{
      try{
        const res=await download(host+'/api/v1/models/'+repo+'/repo/files?Recursive=true&Revision=master',{signal,cache:'no-store'});
        if(!res.ok)throw Error('HTTP '+res.status);
        const files=(await res.json()).Data.Files;
        for(const [key,source] of known){
          if(source!==repo)continue;
          const remotePath=repo===viggle?key.replace('diffusion_models/','int8/'):key;
          const item=files.find(f=>f.Path===remotePath);
          if(!Number.isSafeInteger(item?.Size)||item.Size<=0||!/^[a-f0-9]{64}$/i.test(item.Sha256)){
            errors.push('缺少发布信息 '+path.basename(key));continue;
          }
          next.set(key,{size:item.Size,sha:item.Sha256.toLowerCase(),url:host+'/models/'+repo+'/resolve/master/'+remotePath});
        }
      }catch(e){errors.push(repo+' 查询失败 '+e.message);}
    }));
    signal.throwIfAborted();
    remote=next;checked=next.size?new Date().toLocaleString('zh-CN'):'';
    notice=errors.join(' · ');
  }
  async function digest(stream,meta,key,signal,tmp){
    let count=0;
    const hash=createHash('sha256');
    await pipeline(stream,async function*(chunks){
      for await(const data of chunks){
        count+=data.length;
        if(count>meta.size)throw Error('数据超过发布大小');
        progress=(tmp?'下载并校验 ':'核验 ')+path.basename(key)+' · '+Math.floor(count/meta.size*100)+'%';
        hash.update(data);yield data;
      }
    },tmp?fs.createWriteStream(tmp,{flags:'wx'}):new Writable({write(_,enc,cb){cb();}}),{signal});
    if(count!==meta.size)throw Error('文件长度与发布信息不符');
    return hash.digest('hex');
  }
  async function run({action,key,base}={}){
    if(action==='progress')return progress;
    if(action==='stop'){controller?.abort();return;}
    if(action==='list')return list();
    if(controller)throw Error('已有模型操作正在进行');
    controller=new AbortController();
    const {signal}=controller;
    try{
      if(action==='check'){
        const timer=setTimeout(()=>controller?.abort(Error('查询超时，请重试')),30000);
        try{await check(signal);}finally{clearTimeout(timer);}
        return list();
      }
      if(!known.has(key)||root()!==base)throw Error('请刷新模型目录后重试');
      const meta=remote.get(key),file=path.join(base,key),old=file+'.previous';
      const exists=fs.existsSync(file),stamp=exists?signature(file):'';
      if(action==='verify'&&exists&&meta){
        const sha=await digest(fs.createReadStream(file),meta,key,signal);
        if(signature(file)!==stamp)throw Error('核验时文件发生变化，请重试');
        hashes.set(file,{stamp,sha});
        return list();
      }
      if(busy())throw Error('请等莲华本地生成完成后再操作');
      if(action==='restore'&&fs.existsSync(old)){
        if(!exists){fs.renameSync(old,file);return list();}
        const swap=file+'.'+randomUUID()+'.swap';
        fs.renameSync(file,swap);
        try{fs.renameSync(old,file);}catch(e){fs.renameSync(swap,file);throw e;}
        fs.renameSync(swap,old);
        return list();
      }
      if(action!=='install'||!meta||(!exists&&fs.existsSync(old)))throw Error('请先检查更新');
      const dir=path.dirname(file);
      fs.mkdirSync(dir,{recursive:true});
      if(free(dir)<meta.size+268435456)throw Error('目标盘空间不足，需另留 256 MiB');
      const tmp=file+'.'+randomUUID()+'.part';
      progress='正在连接下载源…';
      try{
        const res=await download(meta.url,{signal,cache:'no-store'});
        if(!res.ok)throw Error('下载失败 HTTP '+res.status);
        const sha=await digest(res.body,meta,key,signal,tmp);
        if(sha!==meta.sha)throw Error('SHA-256 不匹配，请重新检查更新');
        const result=inspect(tmp,key);
        if(result.warning)throw Error(result.warning);
        signal.throwIfAborted();
        if(root()!==base||busy()||(fs.existsSync(file)?signature(file):'')!==stamp)throw Error('模型或任务状态已变化，请稍后重试');
        if(exists){
          if(fs.existsSync(old))fs.renameSync(old,old+'.'+randomUUID());
          fs.renameSync(file,old);
        }
        try{fs.renameSync(tmp,file);}catch(e){if(exists)fs.renameSync(old,file);throw e;}
        hashes.set(file,{stamp:signature(file),sha});
        return list();
      }finally{fs.rmSync(tmp,{force:true});}
    }catch(e){if(signal.aborted)throw Error(signal.reason?.name==='AbortError'?'已取消操作':signal.reason.message);throw e;}
    finally{controller=undefined;progress='';}
  }
  return {run,list,working:()=>!!controller};
}
module.exports={inspect,createManager};
