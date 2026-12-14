import type { ComfyVideoConfig } from './videoGenerationTypes';
import { jzlSkill, type JzlSkillId } from './jzlVideoEditor';

/** Read the actual installed Skill from JZL 0.10.02's read-only API. No media is sent. */
export async function readJzlOriginalSkill(config:ComfyVideoConfig, id:JzlSkillId, signal:AbortSignal):Promise<string>{
  const name=jzlSkill(id).file;
  const root=config.baseUrl.trim().replace(/\/+$/u,'');
  if(!root||!/^https?:\/\//iu.test(root))throw Error('请设置有效的 ComfyUI 地址');
  const url=root+'/jzl/swap_skill_text?'+new URLSearchParams({target:'builtin',name}).toString();
  const headers:Record<string,string>={Accept:'application/json'};
  if(config.apiKey?.trim())headers.Authorization='Bearer '+config.apiKey.trim();
  let status:number, body:string;
  const bridge=window.lianhuaDesktop;
  if(bridge?.videoRequest){
    const requestId='jzl-skill-'+crypto.randomUUID();
    const cancel=()=>{void bridge.cancelVideoRequest(requestId);};
    signal.addEventListener('abort',cancel,{once:true});
    try{signal.throwIfAborted();const response=await bridge.videoRequest({requestId,url,method:'GET',headers,responseType:'text'});status=response.status;body=response.body;}
    finally{signal.removeEventListener('abort',cancel);}
  }else{
    const response=await fetch(url,{headers,signal});status=response.status;body=await response.text();
  }
  signal.throwIfAborted();
  if(status<200||status>=300)throw Error('读取原版 Skill 失败（HTTP '+status+'），请检查 JZL 插件版本及连接。');
  let result:unknown;try{result=JSON.parse(body);}catch{throw Error('JZL Skill 接口返回非 JSON');}
  if(!result||typeof result!=='object')throw Error('JZL Skill 接口响应无效');
  const data=result as {ok?:boolean;name?:string;text?:string};
  if(data.ok!==true||data.name!==name||typeof data.text!=='string'||!data.text.trim()||data.text.length>128000)throw Error('JZL 未返回指定 Skill 全文');
  return data.text;
}
