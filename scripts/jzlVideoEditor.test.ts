import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';
import { JZL_SKILLS, JZL_FIELDS, jzlSkill, validateJzlPrompt, detectJzlEdit, jzlMapping, jzlManagerSettings, bindJzlEdit } from '../src/jzlVideoEditor';
import { jzlWorkflowTemplate } from '../src/jzlWorkflowTemplate';
import { importVideoWorkflowPreset, inspectVideoWorkflowWarnings, isVideoWorkflowReady } from '../src/videoWorkflowLibrary';
import { jzlPromptRequest, jzlPictureRole, jzlNeedsAudio } from '../src/jzlVideoEditor';
import { readJzlOriginalSkill } from '../src/jzlSkillSource';
import { buildDirectorInstruction, H3_REF } from '../src/directorInstructions';
import { bindComfyVideoWorkflow, resolveComfyVideoOutputs } from '../src/comfyuiVideo';
const graph = () => JSON.parse(jzlWorkflowTemplate());
const prompt = (body='<Video 1> follows <Picture 1>.') => '[SHOT_START]\n===H3_PROMPT===\n'+JZL_FIELDS.map(f=>f+': '+body).join('\n')+'\n[SHOT_END]';
assert.equal(JZL_SKILLS.length,24);
assert.equal(new Set(JZL_SKILLS.map(s=>jzlSkill(s[0]).file)).size,24);
assert.equal(jzlSkill('06').file,'06-动物换人skill.md');
assert.equal(jzlSkill('07').file,'07-人换动物skill.md');
assert.equal(jzlMapping(graph())?.images.length,9);
assert.equal(detectJzlEdit(graph())?.outputId,'10');
const bad=graph();bad['9'].inputs.bus=['1',0];assert.equal(detectJzlEdit(bad),undefined);
assert.deepEqual(validateJzlPrompt(prompt(),1,'使用原声'),[]);
assert.ok(validateJzlPrompt(prompt('<Video 1> and <Picture 2>.'),1,'使用原声').length);
assert.ok(validateJzlPrompt(prompt('<Video 1> and <Audio 1>.'),0,'模型生成').length);
assert.ok(validateJzlPrompt(prompt().replace('summary: <Video 1> follows <Picture 1>.','summary:'),1,'使用原声').length);
const g=graph();
g['8'].inputs.media_settings=JSON.stringify({images:[{path:'demo.png'}]});
bindJzlEdit(g,prompt(),['ref.png'],['clip.mp4'],[],{});
const media=JSON.parse(g['8'].inputs.media_settings);
assert.equal(media.images[0].path,'ref.png');
assert.equal(media.videos[0].audio_enabled,true);
assert.equal(g['10'].inputs.keep_segments,true);
assert.throws(()=>bindJzlEdit(graph(),prompt(),['ref.png'],[],[],{}));
assert.throws(()=>bindJzlEdit(graph(),prompt(),['../ref.png'],['clip.mp4'],[],{}));
assert.throws(()=>bindJzlEdit(graph(),prompt(),['ref.png'],['clip.mp4'],['audio.wav'],{}));
// The two branch-specific arguments must not displace one another: JZL
// preflight can omit a video.
const preset = { workflowJson: jzlWorkflowTemplate(), mapping: jzlMapping(graph())! };
assert.doesNotThrow(() => bindComfyVideoWorkflow(preset, prompt(), ['ref.png'], {}, undefined, [], undefined, [], undefined, undefined, true));
const settings=jzlManagerSettings(graph()['9'].inputs.manager_settings,{skill:'23',audio:'参考音频',window:8,builtin:true,megapixels:0.4});
const a=graph();bindJzlEdit(a,'Change speaker',['ref.png'],['clip.mp4'],['voice.wav'],{manager_settings:settings});
assert.equal(JSON.parse(a['8'].inputs.media_settings).audios[0].path,'voice.wav');
assert.throws(()=>bindJzlEdit(graph(),'Change speaker',[],['clip.mp4'],['voice.wav'],{manager_settings:settings}));
assert.equal(JSON.parse(settings).sample_decode.seam.window,22);
assert.deepEqual(JSON.parse(settings).prompt_cfg.api,{});
assert.throws(()=>jzlManagerSettings('{}',{skill:'01',audio:'使用原声',window:21,builtin:false,megapixels:0.4}));

const expectedNames='单人替换 多人替换 单物替换 多物替换 动物替换 动物换人 人换动物 死物替换 背景替换 人物换装 人物换脸 动作迁移 风格转绘 物体消除 素模渲染 材质替换 组合编辑 添加物体 人物消失 局部移除 黑白上色 氛围改造 口播修改 唱歌修改'.split(' ');
const anchors='鞋履 交叉 握点 转手 步态 目标物种 完整人体 刚性 视差 衣褶 五官 光影 笔触 倒影 首帧 反射 改动数量 支撑面 影子 底纹 颗粒 阴影 语速 换气'.split(' ');
const minimum=[1,2,1,2,1,1,1,1,1,1,1,1,1,0,1,0,0,1,0,0,0,0,1,0];
for (const [i,[id,,category,rule,min]] of JZL_SKILLS.entries()) {
  assert.equal(id,String(i+1).padStart(2,'0'));
  assert.equal(jzlSkill(id).file,id+'-'+expectedNames[i]+'skill.md');
  const folder=process.env.JZL_SKILLS_DIR;
  if(folder){
    const full=readFileSync(join(folder,jzlSkill(id).file),'utf8');
    let offset=0;
    for(const section of ['[SHOT_START]','===H3_PROMPT===',...JZL_FIELDS.map(field=>field+':'),'[SHOT_END]']){
      const found=full.indexOf(section,offset);
      assert.ok(found>=offset,id+' '+section);
      offset=found+section.length;
    }
    const request=jzlPromptRequest(id,jzlNeedsAudio(id)?'参考音频':'使用原声','source','target',[],full);
    assert.equal(JSON.parse(request.user).skillText,full);
  }
  assert.equal(category,'主体 主体 主体 主体 主体 主体 主体 主体 场景 主体 主体 表演 风格 场景 风格 风格 综合 场景 场景 场景 风格 场景 音频 音频'.split(' ')[i]);
  assert.equal(min,minimum[i]);
  assert.equal(jzlNeedsAudio(id),i>=22);
  const mode=jzlNeedsAudio(id)?'参考音频':'使用原声';
  const names=Array.from({length:min},(_,n)=>'name-'+n);
  const summary=jzlPromptRequest(id,mode,'source','target',names);
  assert.ok(summary.system.includes(anchors[i]),id);
  assert.equal(summary.system.split(rule).length,2);
  assert.equal(summary.system.includes('<Audio 1>'),i>=22);
  assert.equal(summary.system.includes('<Picture 1>'),min>0);
  assert.match(summary.system,/\[Shot 1\]/);
  const external=jzlPromptRequest(id,mode,'source','target',names,'full\nexternal-rule');
  assert.equal(JSON.parse(external.user).skillText,'full\nexternal-rule');
  assert.ok(!external.system.includes('external-rule') && !external.system.includes(rule));
  assert.equal(external.system.split('[SHOT_START]').length,2);
}
for (const id of ['10','11','13','16'] as const) assert.match(jzlSkill(id).rule,/<Subject 1>.*<Subject 2>/);
for (const [id,relation] of [['12','motion driver'],['15','geometry driver'],['21','edit source): fully_preserved'],['24','[Shot 2]']] as const) {
  assert.ok(jzlPromptRequest(id,id==='24'?'参考音频':'使用原声','source','target',[]).system.includes(relation));
}
assert.match(jzlSkill('06').rule,/源人物.*动物/);
assert.match(jzlSkill('07').rule,/人体.*源动物/);
assert.equal(jzlPictureRole('09'),'scene');
assert.equal(jzlPictureRole('03'),'prop');
assert.equal(jzlPictureRole('13'),'style');
for (const h3Mode of ['t2va','i2va','fl2va','l2va','ref2va'] as const) {
  const text=buildDirectorInstruction({task:'h3-delivery',h3Mode,finalFormat:true}).text;
  assert.equal(text.includes(H3_REF),h3Mode==='ref2va');
  assert.doesNotMatch(text,/SHOT_START|窗口复用|本次无图片/);
}
const imported=importVideoWorkflowPreset(jzlWorkflowTemplate(),'JZL.json',[]);
assert.equal(isVideoWorkflowReady(imported),true);
assert.deepEqual(inspectVideoWorkflowWarnings(imported),[]);
const broken=graph(); broken[10].inputs.videos=['9',1];assert.equal(detectJzlEdit(broken),undefined);
const duplicate=graph();duplicate[11]=duplicate[9];assert.equal(detectJzlEdit(duplicate),undefined);
const base=JSON.parse(graph()[9].inputs.manager_settings);
assert.equal(base.sample_decode.steps,4);
assert.equal(base.sample_decode.second.steps,3);
base.sample_decode.prompt_cfg={source:'内置skill',api:{key:'test-value'}};
base.sample_decode.extra=123;
base.auto_save=false;
const generated=jzlManagerSettings(base,{skill:'17',audio:'模型生成',window:20,builtin:false,megapixels:.4});
assert.ok(!generated.includes('test-value'));
assert.equal(JSON.parse(generated).sample_decode.extra,123);
assert.equal(JSON.parse(generated).auto_save,false);
const nine=Array.from({length:9},(_,i)=>'receipts/'+(i+1)+'.png');
const bound=bindComfyVideoWorkflow(imported,prompt(),nine,{manager_settings:generated},undefined,['source/a.mp4']);
const bus=JSON.parse(String(bound[8].inputs.media_settings));
assert.deepEqual(bus.images.map((item:{path:string})=>item.path),nine);
assert.equal(bus.videos[0].audio_enabled,false);
assert.deepEqual(bus.audios,[]);
assert.equal(imported.workflowJson.includes('source/a.mp4'),false);
assert.throws(()=>bindJzlEdit(graph(),prompt(),[...nine,'x'],['a'],[],{}));
assert.throws(()=>bindJzlEdit(graph(),prompt(),['a'],['a','b'],[],{}));
assert.throws(()=>bindJzlEdit(graph(),prompt(),['a'],['a'],['a','b'],{}));
assert.throws(()=>bindJzlEdit(graph(),prompt(),['D:/x'],['a'],[],{}));
assert.deepEqual(validateJzlPrompt(prompt('<Video 1>\nnote: text: <tag>'),0,'模型生成'),[]);
for(const invalid of [prompt().replace('summary:', 'extra_field: x\nsummary:'),prompt().replace('summary:','retention_analysis:'),prompt().replace('summary:',''),prompt('<Video 2>'),prompt('<Video 1> <Audio 2>')]){
  assert.ok(validateJzlPrompt(invalid,1,'使用原声').length);
}
const resolve=(...names:string[])=>resolveComfyVideoOutputs({outputs:{
  '9':{videos:[{filename:'old_merged_00001_.mp4'}]},'10':{images:names.map(filename=>({filename}))},
}},'http://localhost',imported);
const segment='edit_2次生成分段1_00001.mp4', merged='result_merged_00005_.mp4';
assert.equal(resolve('edit_2次生成成片0_00002.mp4').outputs.length,1);
assert.equal(resolve(segment,merged,merged).outputs[0].filename,merged);
assert.ok(resolve(segment).issue);
assert.ok(resolve(segment,'b.mp4').issue);
assert.ok(resolve(merged,'result_merged_00006_.mp4').issue);
assert.equal(resolve().outputs.length,0);

const config={enabled:true,baseUrl:'http://localhost:8188/',apiKey:'test-only',workflows:[]};
const controller=new AbortController();
const original=globalThis.fetch;
Object.defineProperty(globalThis,'window',{value:{},configurable:true});
try {
  const name=jzlSkill('01').file;
  const read=()=>readJzlOriginalSkill(config,'01',controller.signal);
  for(const response of ['bad', '{}', ...['','x'.repeat(128001)].map(text=>JSON.stringify({ok:true,name,text})),JSON.stringify({ok:true,name:'other',text:'data'})]){
    globalThis.fetch=async()=>new Response(response);
    await assert.rejects(read(),/JZL/);
  }
  globalThis.fetch=async url=>{
    const request=new URL(String(url));
    assert.equal(request.pathname,'/jzl/swap_skill_text');
    assert.equal(request.searchParams.get('target'),'builtin');
    assert.equal(request.searchParams.get('name'),name);
    return Response.json({ok:true,name,text:'exact skill'});
  };
  assert.equal(await read(),'exact skill');
  globalThis.fetch=async()=>new Response('test-only',{status:400});
  await assert.rejects(read(),err=>err instanceof Error && !err.message.includes('test-only') && err.message.includes('400'));
  controller.abort();
  await assert.rejects(read(),{name:'AbortError'});
} finally {
  globalThis.fetch=original;
  Reflect.deleteProperty(globalThis,'window');
}
console.log('JZL editor: 24 profiles, prompt scope, Skill API, import, audio, media binding and recovery passed');
