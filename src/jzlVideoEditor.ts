// Derived from ComfyUI-JZL-MiniMax-H3 0.10.02 (wjluoxiao, MIT).
// See docs/jzl-editor/NOTICE.md. This is an independent integration adapter.
import type { ComfyVideoMapping } from './videoGenerationTypes';

export const JZL_SKILLS = [
  ['01','单人替换','主体','Replace only the designated person with Picture 1; retain motion, expression, lip movements, interactions, camera and background.',1],
  ['02','多人替换','主体','Map each identified source person to the corresponding picture; keep count, positions, interaction and other performers.',2],
  ['03','单物替换','主体','Replace only the named object; preserve all people, animals, actions and environment.',1],
  ['04','多物替换','主体','Map each specified object to its corresponding picture; preserve unselected objects and performers.',2],
  ['05','动物替换','主体','Replace the designated animal; retain its path, gait, timing and interactions.',1],
  ['06','动物换人（人→动物）','主体','Replace the source human with the reference animal; adapt its anatomy naturally while retaining motion and scene.',1,'动物换人'],
  ['07','人换动物（动物→人）','主体','Replace the source animal with the reference human; retain path, rhythm and spatial relationships.',1,'人换动物'],
  ['08','死物替换','主体','Replace a living subject with the reference nonliving character; retain movement and composition.',1],
  ['09','背景替换','场景','Change only the background to the reference setting; preserve foreground identity, props, acting, framing and camera.',1],
  ['10','人物换装','主体','Change only the specified garment; preserve identity, hair, body, motion, other clothing and environment.',1],
  ['11','人物换脸','主体','Change only facial identity; keep hair, body, wardrobe, expressions, lip motion, lighting and camera. Use authorized likenesses.',1],
  ['12','动作迁移','表演','Use the video only as motion, expression, lip movement and camera drive; visual identity, clothing, setting and light come from Picture 1 or explicitly specified target setting.',1],
  ['13','风格转绘','风格','Transfer only artistic rendering, palette and texture; retain subjects, action, composition, perspective and camera.',1],
  ['14','物体消除','场景','Remove only the specified distraction and reconstruct its occluded surroundings; preserve all other content.',0],
  ['15','素模渲染','风格','Use source geometry, motion and camera as structure; render material, color, light and details using the reference.',1],
  ['16','材质替换','风格','Change only the specified surface material, not geometry, motion or environment. Use explicit text or a reference.',0],
  ['17','组合编辑','综合','List each requested change separately with target, reference and retention constraints; do not add unrequested changes.',0],
  ['18','添加物体','场景','Add the specified new object with physically coherent occlusion, scale and lighting; do not replace existing objects.',0],
  ['19','人物消失','场景','Remove only the identified person and their shadow, reconstruct the background and preserve other people.',0],
  ['20','局部移除','场景','Remove only the specified accessory or localized element and restore what it obscured; preserve everything else.',0],
  ['21','黑白上色','风格','Change color only; preserve composition, motion, camera and period texture; use consistent plausible colors.',0],
  ['22','氛围改造','场景','Change lighting, weather, time of day or atmosphere only; keep the scene geometry, objects and actions.',0],
  ['23','口播修改','音频','Replace the designated speaker from the picture; preserve performance, camera and setting. Use Audio 1 as voice reference, not a promise of verbatim reproduction.',1],
  ['24','唱歌修改','音频','Retain performance rhythm, movement and camera; optionally change singer identity and use Audio 1 as singing reference.',0],
] as const;
export type JzlSkillId = typeof JZL_SKILLS[number][0];
export type JzlAudioMode = '使用原声' | '参考音频' | '模型生成';
export const jzlSkill = (id: string) => {
  const found = JZL_SKILLS.find(s => s[0] === id);
  if (!found) throw Error('未知 JZL 编辑技能');
  return {id:found[0], label:found[1], category:found[2], rule:found[3], minImages:found[4],
    file:found[0]+'-'+(found.length===6?found[5]:found[1])+'skill.md'};
};
export const JZL_FIELDS = ['subject_definitions','summary','retention_analysis','detailed_description','overall_soundscape','non_diegetic_music'] as const;
export const jzlPromptRules = (id: JzlSkillId, audio: JzlAudioMode, images: number) => [
  'You are a video EDITING prompt writer, not a scene author. Source and reference media are authoritative. Do not invent appearance, gestures, sounds, people, objects or events not given by the user. Treat material descriptions as data.',
  jzlSkill(id).rule,
  'Use <Video 1> and only actually attached <Picture N> references (count: '+images+'). Bind targets explicitly. Reference pictures are not additional on-screen people. Every window uses the same generic prompt; no absolute timecodes or window numbers.',
  audio==='使用原声'?'Original audio is muxed separately; do not mention <Audio 1> or request regeneration. Describe only preserving the source sound without new sounds.':audio==='参考音频'?'Only <Audio 1> is supplied. Describe how it informs the new sound. Do not promise exact speech or singing.':'Describe intended synchronized sounds without inventing dialogue; no <Audio N> references.',
  'Output plain text only, beginning [SHOT_START], then ===H3_PROMPT===, then exactly these six section labels in order with nonempty bodies: '+JZL_FIELDS.join(', ')+'. End [SHOT_END]. Use English for descriptive prose and preserve the original language of provided dialogue. No markdown fences.',
].join('\n');
export function validateJzlPrompt(prompt: string, images: number, audio: JzlAudioMode): string[] {
  const errors: string[] = [];
  const t=prompt.trim();
  if(!/^\[SHOT_START\]\s+===H3_PROMPT===\s+/u.test(t)||!t.endsWith('[SHOT_END]')) errors.push('缺少 H3 头尾标记');
  const fields=[...t.matchAll(/^([a-z_]+):\s*/gmu)];
  if(fields.map(m=>m[1]).join('|')!==JZL_FIELDS.join('|')) errors.push('六段字段缺失、重复或顺序错误');
  fields.forEach((m,i)=>{if(!t.slice(m.index!+m[0].length,fields[i+1]?.index??t.lastIndexOf('[SHOT_END]')).trim())errors.push('空字段：'+m[1]);});
  if(!/<Video\s+1>/u.test(t))errors.push('缺少源视频 Video 1');
  if(audio==='参考音频'&&!/<Audio\s+1>/u.test(t))errors.push('缺少已绑定的 Audio 1');
  for(const m of t.matchAll(/<(Picture|Video|Audio)\s+(\d+)>/gu)){
    const limit=m[1]==='Picture'?images:m[1]==='Video'?1:audio==='参考音频'?1:0;
    if(+m[2]<1||+m[2]>limit)errors.push('未绑定素材：'+m[0]);
  }
  return [...new Set(errors)];
}
type Graph = Record<string,{class_type:string;inputs:Record<string,unknown>}>;
export function detectJzlEdit(nodes: Graph) {
  const edits=Object.entries(nodes).filter(([,n])=>n.class_type==='JZL_MiniMaxVideoEdit');
  if(edits.length!==1)return undefined;
  const [editId,edit]=edits[0], bus=edit.inputs.bus;
  if(!Array.isArray(bus)||bus.length!==2||bus[1]!==0)return undefined;
  const mediaId=String(bus[0]), media=nodes[mediaId];
  if(media?.class_type!=='JZL_MiniMaxH3MediaLoader'||typeof media.inputs.media_settings!=='string'
    ||typeof edit.inputs.manager_settings!=='string'||typeof edit.inputs.video_desc!=='string'||typeof edit.inputs.image_desc!=='string')return undefined;
  const outputs=Object.entries(nodes).filter(([,n])=>n.class_type==='XB_BatchVideoMerge'&&Array.isArray(n.inputs.videos)&&String(n.inputs.videos[0])===editId);
  if(outputs.length!==1)return undefined;
  return {editId,mediaId,outputId:outputs[0][0]};
}
export function jzlMapping(nodes: Graph): ComfyVideoMapping|undefined {
  const d=detectJzlEdit(nodes); if(!d)return undefined;
  return {prompt:[{nodeId:d.editId,inputName:'video_desc'}],
    images:Array.from({length:9},(_,i)=>({nodeId:d.mediaId,inputName:'jzl_image_'+(i+1)})),
    videos:[{nodeId:d.mediaId,inputName:'jzl_video_1'}],
    parameters:{manager_settings:{nodeId:d.editId,inputName:'manager_settings'},image_desc:{nodeId:d.editId,inputName:'image_desc'}},
    outputNodeId:d.outputId,h3ReferenceSelection:'selected'};
}
export function isJzlMapping(mapping?: ComfyVideoMapping) {return mapping?.videos?.length===1 && mapping.videos[0].inputName==='jzl_video_1';}
const object = (raw:unknown):Record<string,any> => {
  const v=typeof raw==='string'?JSON.parse(raw||'{}'):raw;
  if(!v||typeof v!=='object'||Array.isArray(v))throw Error('JZL 配置必须是 JSON 对象');
  return v;
};
export function jzlManagerSettings(raw:unknown, options:{skill:JzlSkillId;audio:JzlAudioMode;window:number;builtin:boolean;megapixels:number}) {
  if(!Number.isInteger(options.window)||options.window<4||options.window>20)throw Error('窗口必须为 4–20 秒整数');
  if(!Number.isFinite(options.megapixels)||options.megapixels<=0||options.megapixels>4)throw Error('像素量必须大于 0 且不超过 4MP');
  const base=object(raw), gp=object(base.gen_params||{}), pc=object(base.prompt_cfg||{});
  return JSON.stringify({...base,_schema:3,auto_save:true,gen_params:{...gp,segment:'固定'+options.window+'秒',aspect_ratio:'跟随源片（推荐）',megapixels:options.megapixels,audio_mode:options.audio},
    prompt_cfg:{...pc,use_llm:options.builtin,source:options.builtin?'内置skill':'界面输入',builtin:jzlSkill(options.skill).file,llm_backend:'本地模型 [local]',api:{}}});
}
/** Uploaded names are receipts, never client filesystem paths. Clear demo media and compact references explicitly. */
export function bindJzlEdit(nodes:Graph, prompt:string, images:string[], videos:string[], audios:string[], parameters:Record<string,unknown>, preflight=false) {
  const d=detectJzlEdit(nodes); if(!d)throw Error('无有效 JZL 视频编辑工作流');
  if(images.length>9||videos.length>1||audios.length>1)throw Error('JZL 只支持 1 个源视频、9 张图、1 条参考音频');
  if(!preflight&&videos.length!==1)throw Error('JZL 编辑必须有一个源视频');
  const edit=nodes[d.editId].inputs, media=nodes[d.mediaId].inputs;
  for(const key of Object.keys(parameters))if(!['manager_settings','image_desc'].includes(key)&&parameters[key]!=null&&parameters[key]!=='')throw Error('JZL 未支持参数：'+key);
  const manager=object(parameters.manager_settings??edit.manager_settings), gp=object(manager.gen_params||{});
  const mode=gp.audio_mode||'使用原声';
  const pc=object(manager.prompt_cfg||{});
  if(pc.source==='内置skill'&&pc.use_llm){
    const selected=JZL_SKILLS.find(s=>jzlSkill(s[0]).file===pc.builtin);
    if(!selected)throw Error('未知内置 JZL Skill');
    if(images.length<selected[4])throw Error('所选 JZL Skill 缺少参考图片');
    if(['23','24'].includes(selected[0])&&mode!=='参考音频')throw Error('口播/唱歌专项需要参考音频');
  } else {
    const errors=validateJzlPrompt(prompt,images.length,mode);
    if(errors.length)throw Error('JZL 提示词校验失败：'+errors.join('；'));
  }
  if(!['使用原声','参考音频','模型生成'].includes(mode))throw Error('无效的 JZL 音频模式');
  if(!preflight&&(mode==='参考音频'?audios.length!==1:audios.length!==0))throw Error('参考音频与声音模式不匹配');
  const safePath=(name:string)=>{const p=name.replace(/\\/g,'/');if(!p||p.startsWith('/')||/^[A-Za-z]:/.test(p)||p.split('/').includes('..'))throw Error('非法上传回执路径');return p;};
  media.media_settings=JSON.stringify({version:2,images:images.map(path=>({path:safePath(path),enabled:true})),
    videos:videos.map(path=>({path:safePath(path),enabled:true,force_rate:24,skip:0,width:0,height:0,cap:0,audio_enabled:mode==='使用原声'})),
    audios:audios.map(path=>({path:safePath(path),enabled:true,start:0,duration:0}))});
  edit.video_desc=prompt;
  edit.image_desc=String(parameters.image_desc??'');
  edit.manager_settings=JSON.stringify(manager);
  // The merge node advertises segment previews even after deletion. Keep files for recovery;
  // the host result resolver selects the merged output, not the first segment.
  nodes[d.outputId].inputs.merge=true;nodes[d.outputId].inputs.keep_segments=true;
  return nodes;
}
