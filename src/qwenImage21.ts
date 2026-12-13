import type {AppSettings,ImageApiConfig} from './types';

// Only this managed template has variable inputs. User-authored graphs stay intact.
export const qwen21Marker='lianhua-qwen-image21-v1';
export function qwen21Graph(){
  const node=(class_type:string,inputs:Record<string,unknown>)=>({class_type,inputs});
  return {
    '177':node('LoadImage',{image:'__REFERENCE_IMAGE_1__'}),
    '192':node('CLIPLoader',{clip_name:'qwen3vl_8b_int8_convrot.safetensors',type:'qwen_image',device:'default'}),
    '197':node('VAELoader',{vae_name:'qwen_image_2.1_vae_bf16.safetensors'}),
    '310':node('UNETLoader',{unet_name:'Qwen/qwen_image_2.1_bf16.safetensors',weight_dtype:'default'}),
    '408':{...node('TextEncodeQwenImage21',{prompt:'__PROMPT__',negative_prompt:'__NEGATIVE_PROMPT__',resolution:1024,
      clip:['192',0],vae:['197',0],'images.image_1':['177',0]}),_meta:{title:'Qwen Image 2.1',template:qwen21Marker}},
    '411':node('EmptyLatentImage',{width:'__WIDTH__',height:'__HEIGHT__',batch_size:1}),
    '471':node('QwenImage21Cache',{device:'auto',dtype:'default',model:['310',0]}),
    '409':node('KSampler',{model:['471',0],positive:['408',0],negative:['408',1],latent_image:['411',0],
      seed:'__SEED__',steps:25,cfg:1,sampler_name:'euler',scheduler:'simple',denoise:1}),
    '166':node('VAEDecode',{samples:['409',0],vae:['197',0]}),
    '468':node('SaveImage',{filename_prefix:'Lianhua/Qwen21',images:['166',0]}),
  };
}
export function sizeQwenReferences(graph:Record<string,unknown>,count:number){
  const text=graph['408'] as ReturnType<typeof qwen21Graph>['408']|undefined;
  if(count&&text?._meta?.template==='lianhua-qwen-image21-text')throw Error('纯文生图不接收图片，请切换到 Qwen 2.1 自动参考编辑。');
  if(text?._meta?.template!==qwen21Marker||text.class_type!=='TextEncodeQwenImage21')return;
  if(count>16)throw Error('Qwen Image 2.1 最多接收 16 张参考图。');
  if(!count){
    delete graph['177'];
    delete text.inputs['images.image_1'];
  }
  for(let i=2;i<=count;i++){
    const id=String(500+i);
    if(Object.prototype.hasOwnProperty.call(graph,id))throw Error('Qwen 参考图自动槽与已有节点冲突。');
    graph[id]={class_type:'LoadImage',inputs:{image:'__REFERENCE_IMAGE_'+i+'__'}};
    text.inputs['images.image_'+i]=[id,0];
  }
}
export function addQwenProfile(settings:AppSettings,select=true):AppSettings{
  const c=settings.comfyuiVideo;
  if(!c?.baseUrl?.trim())throw Error('请先配置 ComfyUI 视频连接。');
  const root=c.baseUrl.trim().replace(/\/+$/,'');
  const u=new URL(root);
  if(!/^https?:$/.test(u.protocol)||u.password||u.username||u.search||u.hash)throw Error('请核对 ComfyUI 服务地址。');
  const now=Date.now(),id='qwen21-'+crypto.randomUUID();
  const workflowJson=JSON.stringify(qwen21Graph(),null,2);
  const make=(name:string,json:string)=>({name,id:'wf-'+crypto.randomUUID(),createdAt:now,updatedAt:now,workflowJson:json});
  const text=qwen21Graph();
  sizeQwenReferences(text,0);
  text['408']._meta.template='lianhua-qwen-image21-text';
  const adaptive=make('Qwen Image 2.1 · 自动文生图 / 参考编辑',workflowJson);
  const workflows=[adaptive,make('Qwen Image 2.1 · 纯文生图',JSON.stringify(text,null,2))];
  const config:ImageApiConfig={enabled:true,backend:'comfyui',baseUrl:root,apiKey:c.apiKey,model:'Qwen Image 2.1',
    comfyuiPathMode:c.promptPath&&c.promptPath!=='/prompt'?'custom':'preset',comfyuiPromptPath:c.promptPath||'/prompt',
    imagePixelStep:32,imageSupportedResolutions:['1K'],workflowJson,comfyuiWorkflows:workflows,activeComfyuiWorkflowId:adaptive.id};
  const profile={...config,id,name:'Qwen 2.1 · '+u.hostname.split('.')[0].slice(0,8),createdAt:now,updatedAt:now};
  return {...settings,imageApiProfiles:[...settings.imageApiProfiles,profile],...(select?{activeImageApiProfileId:id,imageApi:config}:{})};
}
