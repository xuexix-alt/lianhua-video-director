const path=require('node:path');
const {inspect}=require('./telaModels.cjs');
const standard25='1.0,0.986,0.972,0.957,0.940,0.923,0.905,0.885,0.864,0.842,0.818,0.792,0.765,0.735,0.702,0.667,0.628,0.585,0.538,0.486,0.429,0.364,0.290,0.207,0.111,0.0';
const pinSamplers=['res_multistep','dpmpp_2m','dpmpp_2m_sde','er_sde','dpmpp_3m_sde'];
function adapters(info,f){
  const files=[],args=[],seen=new Set();
  for(const dir of ['loras','refmods']){
    const mods=f[dir]??[];
    const ref=dir==='refmods';
    if(!Array.isArray(mods)||mods.length>8||mods.length&&f.mode!=='ref')throw Error('多参考模式每类最多挂载 8 个模型');
    for(const mod of mods){
      const {name,strength,copies,method}=mod||{};
      if(!name||!info[dir]?.includes(name)||path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('请重新选择本地 '+dir+' 模型');
      const id=dir+'/'+path.basename(name).toLowerCase();
      if(seen.has(id)||!ref&&/pika_h3|turbo|fl2v/i.test(name))throw Error('重复或不适用的 LoRA，请在采样预设选择加速模型');
      seen.add(id);
      if(!Number.isFinite(strength)||strength<0||strength>(ref?1:2))throw Error('模型权重超出范围');
      if(ref?(!Number.isInteger(copies)||copies<1||copies>10):!['fold','branch','ref'].includes(method))throw Error('检查 RefMod 份数或 LoRA 加载方式');
      const file=path.join(info.modelRoot,dir,name);
      const check=inspect(file,dir+'/'+name);
      if(check.warning)throw Error(name+' '+check.warning);
      files.push([dir,name]);
      args.push(ref?'--refmod':'--lora',file+':'+strength+':'+(ref?copies:method));
    }
  }
  return {files,args};
}
module.exports={adapters,standard25,pinSamplers};
