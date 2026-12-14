// API graph flattened from the supplied 09 workflow (no personal media, no credentials).
export function jzlWorkflowTemplate() {
  const modelDir='MiniMax-H3/';
  const manager={_schema:3,auto_save:true,gen_params:{segment:'固定6秒',aspect_ratio:'跟随源片（推荐）',megapixels:0.4,scale_factor:1,upscale_scale:1.2,second_mode:'放大倍数',second_width:1280,second_height:704,audio_mode:'使用原声'},
    prompt_cfg:{use_llm:false,source:'界面输入',builtin:'01-单人替换skill.md',llm_backend:'本地模型 [local]',llm:{clip_name:'Qwen-Image/qwen3.5_9b_qwen_image_2.1_pe_i2i.int8_convrot.safetensors',max_length:8192},api:{}},
    sample_decode:{sample_mode:'常规采样',sampler:'euler',scheduler:'simple',sigmas_mode:'custom',custom_sigmas:'1.0, 0.972973, 0.923077, 0.8, 0.571429, 0.333333, 0.0',steps:4,cfg:1,seed:0,seed_mode:'randomize',decode_cleanup:'卸载显存模型',selflift:{
      steps:8,transition_step:6,lowres_scale:0.5,rho:0.6,w_min:0.5,w_max:1,upscaler_model:'none',
      upscaler_unload:true,highres_tiling:false},seam:{window:22},
      second:{enabled:false,sampler:'euler',scheduler:'simple',sigmas_mode:'custom',
        custom_sigmas:'0.909375, 0.725, 0.421875, 0.0000',steps:3,denoise:0.3,precision:'bf16',
        upscaler_model:modelDir+'minimax_h3_latent_upscaler_3d_conv_v1_bf16.safetensors',
        device:'cuda',tiling:'关闭',tiling_tiles:2,tiling_overlap:128}},save:{}};
  const graph={
    '1':{class_type:'UNETLoader',inputs:{unet_name:modelDir+'minimax_h3_ref2va_pruned_int8_convrot.safetensors',weight_dtype:'default'}},
    '2':{class_type:'CLIPLoader',inputs:{clip_name:modelDir+'qwen3vl_32b_minimax_h3_int8_convrot.safetensors',type:'minimax',device:'default'}},
    '3':{class_type:'VAELoader',inputs:{vae_name:modelDir+'minimax_h3_video_vae_int8_convrot.safetensors'}},
    '4':{class_type:'VAELoader',inputs:{vae_name:modelDir+'minimax_h3_audio_vae_fp32.safetensors'}},
    '5':{class_type:'XB_TripleLoraLoaderModelOnly',inputs:{model:['1',0],lora_01:modelDir+'pika_h3_flex_ref2va_v1_bf16.safetensors',strength_01:1,lora_02:'关闭',strength_02:1,lora_03:'关闭',strength_03:1}},
    '6':{class_type:'MiniMaxH3SigmaShift',inputs:{model:['5',0],shift_video:12,shift_audio:3}},
    '7':{class_type:'XB_SageAttentionAccelerator',inputs:{model:['6',0],preset:'comfy kitchen attention'}},
    '8':{class_type:'JZL_MiniMaxH3MediaLoader',inputs:{media_settings:JSON.stringify({version:2,images:[],audios:[],videos:[]})}},
    '9':{class_type:'JZL_MiniMaxVideoEdit',inputs:{model:['7',0],clip:['2',0],vae:['3',0],audio_vae:['4',0],bus:['8',0],story_name:'video/JZL/edit',manager_settings:JSON.stringify(manager),video_desc:'',image_desc:''}},
    '10':{class_type:'XB_BatchVideoMerge',inputs:{videos:['9',0],merge:true,keep_segments:true,filename_prefix:'video/JZL/result',format:'auto','format.codec':'auto'}}
  };
  return JSON.stringify(graph,null,2);
}
