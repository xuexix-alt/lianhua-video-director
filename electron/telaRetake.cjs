// Rebuild a frame interval of a completed local video, never an internal latent window.
const path = require('node:path');
const {promisify} = require('node:util');
const exec = promisify(require('node:child_process').execFile);
const quiet = ['-hide_banner','-loglevel','error','-nostdin'];

async function probe(home,file) {
  const {stdout}=await exec(path.join(home,'ffmpeg','ffprobe.exe'),[
    '-v','error','-show_entries','stream=codec_type,width,height,avg_frame_rate,nb_frames,pix_fmt','-of','json',file
  ],{windowsHide:true});
  const {streams}=JSON.parse(stdout);
  const video=streams.find(s=>s.codec_type==='video');
  const [rate,den]=String(video?.avg_frame_rate).split('/').map(Number);
  if(!video||!den||rate!==24*den||!Number.isSafeInteger(+video.nb_frames))
    throw Error('局部重做需要可读取帧数的 24 fps 成片');
  return {frames:+video.nb_frames,size:video.width+'x'+video.height,pix:video.pix_fmt,audio:streams.some(s=>s.codec_type==='audio')};
}
function retakeSpec(request,parent,project,info) {
  if(parent?.project!==project||parent?.state!=='完成'||!parent.file?.relativePath||parent.form.mode==='image')
    throw Error('请从当前项目已完成的本机视频选择原片');
  const {start,end,prompt}=request;
  const length=end-start;
  if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||length<5||length>360||end>Math.round(parent.form.seconds*24))
    throw Error('重做区间需在原片内，长度为 5–360 帧');
  if(typeof prompt!=='string'||!prompt.trim()||prompt.includes('||'))throw Error('请输入这段动作的单段提示词');
  const checkpoint=info.models.find(m=>/fl2v/i.test(m)&&/int8/i.test(m))||info.models.find(m=>/fl2v/i.test(m));
  if(!checkpoint)throw Error('需先安装首尾帧 FL2V 模型');
  const encoder=info.encoders.includes(parent.form.encoder)?parent.form.encoder:info.encoders.find(e=>/h3/i.test(e));
  if(!encoder)throw Error('需先安装 H3 文本编码器');
  const frames=Math.max(22,Math.ceil((length-5)/17)*17+5);
  const form={...parent.form,swap:undefined,loras:[],refmods:[],standard25:false,mode:'frame',audio:'none',window:0,seconds:length/24,seed:request.seed,
    images:[],clip:'',checkpoint,encoder,prompt,director:undefined,speed:'normal'};
  if(!Number.isSafeInteger(form.seed)||form.seed< -1||form.seed>2147483647)throw Error('种子范围为 -1 到 2147483647');
  return {form,frames,prompt};
}
async function anchors(home,source,dir,range,execute) {
  const meta=await probe(home,source);
  if(range.end>meta.frames)throw Error('原片长度不足，请重新选择结束帧');
  const files=['first.png','last.png'].map(name=>path.join(dir,name));
  await execute([...quiet,'-i',source,'-filter_complex',
    '[0:v]split=2[a][b];[a]select=eq(n\\,'+range.start+')[first];[b]select=eq(n\\,'+(range.end-1)+')[last]',
    '-map','[first]','-frames:v','1','-update','1',files[0],'-map','[last]','-frames:v','1','-update','1',files[1]]);
  return {files,meta};
}
async function splice(home,source,replacement,output,range,meta,execute) {
  const made=await probe(home,replacement);
  if(made.size!==meta.size||made.frames<3)throw Error('重做结果的尺寸或帧数异常');
  const {start,end}=range;
  const n=end-start;
  // Resample between both anchors rather than trimming the generated tail away.
  // Retain the source boundary frames themselves. Only the interior is replaced.
  const filter=[
    '[0:v]split=2[a][b]',
    '[a]trim=end_frame='+(start+1)+',setpts=PTS-STARTPTS[head]',
    '[1:v]settb=AVTB,setpts=N*('+n+'-1)*1000000/(24*('+made.frames+'-1)),fps=24:round=near,trim=start_frame=1:end_frame='+(n-1)+',setpts=PTS-STARTPTS[mid]',
    '[b]trim=start_frame='+(end-1)+',setpts=PTS-STARTPTS[tail]',
    '[head][mid][tail]concat=n=3:v=1:a=0,setpts=N/(24*TB)[out]'
  ].join(';');
  await execute([...quiet,'-i',source,'-i',replacement,'-filter_complex',filter,
    '-map','[out]','-map','0:a?','-c:a','copy','-c:v','libx264','-preset','veryfast','-crf','0',
    '-pix_fmt',meta.pix,'-r','24','-movflags','+faststart',output]);
  const result=await probe(home,output);
  if(result.frames!==meta.frames||result.size!==meta.size||result.audio!==meta.audio)
    throw Error('合成后帧数、画幅或音轨不一致，未导入结果');
}
module.exports={probe,retakeSpec,anchors,splice};
