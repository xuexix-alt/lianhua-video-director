const fs=require('node:fs');
const path=require('node:path');
const {promisify}=require('node:util');
const run=promisify(require('node:child_process').execFile);
const {pythonExecutable}=require('./shotDetect.cjs');
const wf=require('./telaWorkflow.cjs');

function paths(dir){
  const temp=['detected.mkv','motion.mp4','faces.mkv','face-mask.mp4','face-prompt.txt','fixed.mp4','fixed-final.mp4'];
  return temp.map(name=>path.join(dir,name));
}
function guide(form,files,dir){
  return form.swap?.blur?[...files.slice(0,-1),paths(dir)[1]]:files;
}
function facePlan(home,dir,render,files,args,windows,engine){
  const f=render.form,s=f.swap;
  if(!s)return;
  if(f.mode!=='ref'||!f.clip||!f.images.length||files.length!==f.images.length+1||
      !/\.(mp4|mov|mkv|avi|webm|m4v)$/i.test(files.at(-1)))throw Error('单人替换需要人物图和一段动作参考片');
  if(![0,1,2,3].includes(s.blur)||typeof s.fix!=='boolean'||!Number.isFinite(s.denoise)||s.denoise<0.1||s.denoise>1)
    throw Error('请检查单人替换强度');
  if(!Array.isArray(s.uses)||s.uses.length!==f.images.length||s.uses.some(v=>typeof v!=='string'||!v.trim()||v.length>160||/[<>|\r\n]/.test(v)))
    throw Error('请为每张人物图填写参考用途');
  const plan={skipMulti:s.skipMulti===true,blur:s.blur,fix:s.fix,denoise:s.denoise,uses:s.uses};
  if(!s.blur&&!s.fix)return plan;
  const model=path.join(home,'assets','face','face_detection_yunet_2023mar.onnx');
  const worker=path.join(__dirname,'telaFace.py').replace(/([\\/])app\.asar(?=[\\/])/u,'$1app.asar.unpacked');
  if(!fs.existsSync(model)||!fs.existsSync(worker))throw Error('缺少 YuNet 或本地人脸处理脚本，请检查 Tela 安装');
  Object.assign(plan,{model,worker,python:pythonExecutable(process.env),modelHash:wf.hash(fs.readFileSync(model)),workerHash:wf.hash(fs.readFileSync(worker))});
  if(!s.fix)return plan;
  if(!/ref2va/i.test(f.checkpoint)||/w4a8/i.test(f.checkpoint))throw Error('二次修复请选 Ref2VA INT8 或 BF16 主模型，或关闭修复');
  for(const flag of ['--canvas','--mask','--denoise','--facefix'])if(!engine.flags.has(flag))throw Error('引擎不支持 '+flag);
  const [,,,mask,prompt,fixed]=paths(dir);
  const raw=args.at(-1);
  const repair=args.slice();
  const index=repair.lastIndexOf('--ref');
  if(index<0||repair[index+1]!==guide(f,files,dir).at(-1))throw Error('参考视频次序异常');
  repair.splice(index,2);
  repair[repair.indexOf('--prompt')+1]='@'+prompt;
  repair[repair.indexOf('--audio')+1]=f.audio==='none'?'none':raw;
  repair.splice(-2,2,'--canvas',raw,'--mask',mask+':grow=8:feather=12','--denoise',String(s.denoise),'--facefix','-o',fixed);
  const line='Refine only the face of the same person. Preserve expression, gaze, motion and lighting. '+s.uses.map((use,i)=>'<Picture '+(i+1)+'>: '+use).join('; ');
  return {...plan,args:repair,prompt:Array(windows).fill(line).join(' || ')};
}
async function checkPython(plan){
  if(!plan?.python)return;
  try{await run(plan.python,['-X','utf8','-c','import cv2,numpy;assert cv2.FaceDetectorYN'],{windowsHide:true,timeout:18000});}
  catch{throw Error('需要镜头分析 Python 环境中的 OpenCV 和 NumPy。请检查 LIANHUA_SHOT_PYTHON 或关闭人脸处理');}
}
async function detect(plan,dir,src,mask,execute,ffmpeg){
  const [blur,guide,faces,out]=paths(dir);
  const target=mask?faces:blur;
  await execute(plan.python,['-X','utf8',plan.worker,plan.model,src,target,String(mask?0:plan.blur),plan.skipMulti?'skip':'stop']);
  const args=['-v','error','-i',target];
  if(!mask)args.push('-i',src,'-map','0:v:0','-map','1:a:0?','-c:a','aac');
  await ffmpeg([...args,'-c:v','libx264','-pix_fmt','yuv420p','-crf',mask?'0':'14',mask?out:guide]);
  fs.rmSync(target,{force:true});
}
module.exports={paths,guide,facePlan,checkPython,detect};
