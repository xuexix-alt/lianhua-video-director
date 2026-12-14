import { readJzlOriginalSkill } from '../jzlSkillSource';
import { useEffect, useRef, useState } from 'react';
import type { AppSettings, Project, ViewKey } from '../types';
import type { VideoGenerationDraft } from '../videoGenerationTypes';
import { assetPreviewUrl } from '../media';
import { isVideoDirectorImage } from '../videoDirectorDraft';
import { isVideoDirectorMotionVideo } from '../videoMotionReferences';
import { isVideoDirectorAudio, videoAudioBindingId } from '../videoAudioReferences';
import { parseComfyVideoWorkflow, withComfyEasyH3Media } from '../comfyuiVideo';
import { requestTextModel } from '../services/llm';
import { detectJzlEdit, JZL_SKILLS, jzlSkill, jzlManagerSettings, jzlPromptRequest, jzlPictureRole, jzlNeedsAudio, validateJzlPrompt, type JzlAudioMode, type JzlSkillId } from '../jzlVideoEditor';
import { jzlWorkflowTemplate } from '../jzlWorkflowTemplate';
import './JzlEditPanel.css';

interface Props {project:Project; settings:AppSettings; initialVideoId?:string; onBack:()=>void; navigate:(view:ViewKey)=>void; send:(draft:VideoGenerationDraft)=>void}
function downloadTemplate(){
  const url=URL.createObjectURL(new Blob([jzlWorkflowTemplate()],{type:'application/json'}));
  const link=document.createElement('a');link.href=url;link.download='JZL-Ref2VA-Editor.api.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
export default function JzlEditPanel({project,settings,initialVideoId,onBack,navigate,send}:Props){
  const videos=project.assets.filter(a=>!a.missing&&isVideoDirectorMotionVideo(a));
  const images=project.assets.filter(a=>!a.missing&&isVideoDirectorImage(a));
  const audios=project.assets.filter(a=>!a.missing&&isVideoDirectorAudio(a));
  const workflows=(settings.comfyuiVideo?.workflows||[]).flatMap(w=>{
    try{const graph=parseComfyVideoWorkflow(w.workflowJson),nodes=detectJzlEdit(graph);return nodes?[{preset:withComfyEasyH3Media(w),graph,nodes}]:[];}catch{return [];}
  });
  const [workflowId,setWorkflow]=useState(workflows[0]?.preset.id||'');
  const workflow=workflows.find(w=>w.preset.id===workflowId);
  const [videoId,setVideo]=useState(initialVideoId||videos[0]?.id||'');
  const video=videos.find(a=>a.id===videoId);
  const [skillId,setSkill]=useState<JzlSkillId>('01');
  const skill=jzlSkill(skillId);
  const [pictureIds,setPictures]=useState<string[]>([]);
  const [audioMode,setAudioMode]=useState<JzlAudioMode>('使用原声');
  const [audioId,setAudio]=useState('');
  const [windowSec,setWindow]=useState(6);
  const [mp,setMp]=useState(.4);
  const [source,setSource]=useState('');
  const [target,setTarget]=useState('');
  const [builtin,setBuiltin]=useState(false);
  const [skillSource,setSkillSource]=useState<'original'|'summary'|'custom'>('original');
  const [customSkill,setCustomSkill]=useState('');
  const [usedSkill,setUsedSkill]=useState('');
  const [phase,setPhase]=useState('');
  const [prompt,setPrompt]=useState('');
  const [approved,setApproved]=useState('');
  const [candidateKey,setCandidateKey]=useState('');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const ctrl=useRef<AbortController | undefined>(undefined);
  const skillFile=useRef<File | undefined>(undefined);
  const settingsKey=JSON.stringify([project.id,workflowId,videoId,skillId,pictureIds,audioMode,audioId,windowSec,mp,source,target,builtin,skillSource,customSkill]);
  const key=JSON.stringify([settingsKey,prompt]);
  const issues=validateJzlPrompt(prompt,pictureIds.length,audioMode);
  const sourceIssues=[
    !workflow?'先在设置中导入并选择 JZL API 工作流。':'',
    !settings.comfyuiVideo?.enabled?'请启用 ComfyUI 连接。':'',
    !video?'请选择源视频。':'',
    pictureIds.length<skill.minImages?'当前技能需要至少 '+skill.minImages+' 张图。':'',
    pictureIds.some(id=>!images.some(a=>a.id===id))?'参考图已缺失。':'',
    audioMode==='参考音频'&&!audios.some(a=>a.id===audioId)?'请选择参考音频。':'',
    jzlNeedsAudio(skillId)&&audioMode!=='参考音频'?'口播/唱歌专项需使用参考音频。':'',
    !source.trim()?'请说明原片中的编辑对象与任务。':'',
  ].filter(Boolean);
  useEffect(()=>()=>{ctrl.current?.abort();ctrl.current=undefined;skillFile.current=undefined;},[]);
  useEffect(()=>{setApproved('');setCandidateKey('');setUsedSkill('');},[settingsKey]);
  function movePicture(from:number, to:number){
    setPictures(old=>{
      const next=[...old];
      next.splice(to,0,...next.splice(from,1));
      return next;
    });
  }
  async function generate(){
    const c=new AbortController();ctrl.current=c;setBusy(true);setError('');setApproved('');setCandidateKey('');setPrompt('');setUsedSkill('');setPhase('正在准备专项规则');
    try{
      if(!settings.textApi.enabled)throw Error('请启用文本模型 API，或手动输入六段式提示词。');
      let fullSkill='';
      if(skillSource==='original'){
        if(!settings.comfyuiVideo?.enabled)throw Error('读取原版 Skill 需要已启用的 JZL ComfyUI 连接；也可明确选择摘要或导入文件。');
        setPhase('正在读取服务器原版 Skill');
        fullSkill=await readJzlOriginalSkill(settings.comfyuiVideo,skillId,c.signal);
        c.signal.throwIfAborted();
        setUsedSkill('服务器原版 · '+skill.file+' · '+fullSkill.length+' 字符');
      }else if(skillSource==='custom'){
        if(!customSkill.trim())throw Error('请导入自定义 Skill Markdown');
        fullSkill=customSkill;setUsedSkill('用户导入 · '+fullSkill.length+' 字符');
      }else setUsedSkill('莲华内置摘要规则');
      c.signal.throwIfAborted();setPhase('正在生成六段式候选稿');
      const {system,user}=jzlPromptRequest(skillId,audioMode,source,target,
        pictureIds.map(id=>images.find(a=>a.id===id)?.name || ''),fullSkill || undefined);
      const result=await requestTextModel(settings.textApi,system,user,c.signal,{disableThinking:true,onTextDelta:delta=>{if(!c.signal.aborted)setPrompt(old=>old+delta);}});
      c.signal.throwIfAborted();setPrompt(result.trim());setCandidateKey(settingsKey);
      const invalid=validateJzlPrompt(result,pictureIds.length,audioMode);if(invalid.length)setError('候选稿需要修正：'+invalid.join('；'));
    }catch(e){if(!c.signal.aborted)setError(e instanceof Error?e.message:String(e));}
    finally{if(ctrl.current===c){setBusy(false);setPhase('');ctrl.current=undefined;}}
  }
  function deliver(){
    if(!workflow||!video||sourceIssues.length||(!builtin&&(approved!==key||issues.length)))return;
    try{
      const manager=jzlManagerSettings(workflow.graph[workflow.nodes.editId].inputs.manager_settings,{skill:skillId,audio:audioMode,window:windowSec,builtin,megapixels:mp});
      const mapping=workflow.preset.mapping;
      const slot=mapping.videos![0];
      send({name:video.name+' · '+skill.label,prompt:builtin?source.trim():prompt.trim(),backend:'comfyui',workflowId:workflow.preset.id,
        origin:'custom',promptMode:'raw',sourceDurationSec:video.durationSec,
        references:pictureIds.map((assetId,slotIndex)=>({assetId,role:jzlPictureRole(skillId),slotIndex})),
        videoReferences:[{assetId:videoId,slotIndex:0,bindingId:JSON.stringify([slot.nodeId,slot.inputName]),purpose:'remix',uploadMode:'original'}],
        audioSelectionMode:audioMode==='参考音频'?'override':'none',
        audioReferences:audioMode==='参考音频'?[{assetId:audioId,slotIndex:0,bindingId:videoAudioBindingId(undefined,0,workflow.preset),target:{kind:'voiceover'},retainMode:'reference'}]:[],
        parameters:{manager_settings:manager,image_desc:builtin?target.trim():''}});
    }catch(e){setError(e instanceof Error?e.message:String(e));}
  }
  return <div className="remix jzl-editor">
    <header><div><strong>H3 全能视频编辑</strong><small>　JZL Ref2VA · 联合窗口采样</small></div><button className="btn small" onClick={onBack}>返回参考片改编</button><button className="btn small" onClick={()=>navigate('assets')}>资产库</button></header>
    <fieldset disabled={busy}>
      <aside>
        <section><h3>01 · 源视频与参考素材</h3><select aria-label="源视频" value={videoId} onChange={e=>setVideo(e.target.value)}><option value="">选择项目视频</option>{videos.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>
          {video&&<video controls playsInline preload="metadata" src={assetPreviewUrl(video)}/>}
          <small>源视频始终是 Video 1。只选一条源片，支持整段编辑；剪片请使用镜头工坊。</small>
          <div className="jzl-pictures">{pictureIds.map((id,i)=>{const a=images.find(x=>x.id===id);return <div key={id}>{a&&<img src={assetPreviewUrl(a)} alt={a.name}/>}<small>Picture {i+1} · {a?.name||'已缺失'}</small>
            <button className="btn small" disabled={i===0} onClick={()=>movePicture(i,i-1)}>前移</button>
            <button className="btn small" disabled={i===pictureIds.length-1} onClick={()=>movePicture(i,i+1)}>后移</button>
            <button className="btn small" onClick={()=>setPictures(old=>old.filter(x=>x!==id))}>移除</button></div>;})}</div>
          <select aria-label="追加参考图" value="" disabled={pictureIds.length>=9} onChange={e=>{const id=e.target.value;if(id)setPictures(old=>[...old,id]);}}><option value="">＋ 按顺序添加参考图（最多9张）</option>{images.filter(a=>!pictureIds.includes(a.id)).map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>
          <small>选择顺序决定 Picture 编号。多人、多物必须在描述中逐一对位。</small>
        </section>
        <section><h3>02 · 联合采样与声音</h3>
          <select aria-label="JZL 工作流" value={workflowId} onChange={e=>setWorkflow(e.target.value)}><option value="">选择 JZL API 工作流</option>{workflows.map(w=><option key={w.preset.id} value={w.preset.id}>{w.preset.name}</option>)}</select>
          <div className="rm-row"><button className="btn small" onClick={downloadTemplate}>下载 API 工作流模板</button><button className="btn small" onClick={()=>navigate('settings')}>导入与连接设置</button></div>
          <small>服务器需安装 JZL 0.10.02 与 XB_ToolBox 0.11.12、相应模型。模板已展开原工作流子图；模型路径需按服务器实际目录核对。</small>
          <label>窗口时长<select value={windowSec} onChange={e=>setWindow(+e.target.value)}>{Array.from({length:17},(_,i)=>i+4).map(n=><option key={n} value={n}>{n} 秒</option>)}</select></label>
          <label>生成像素量<select value={mp} onChange={e=>setMp(+e.target.value)}>{[.4,.6,1,1.5,2].map(n=><option key={n} value={n}>{n} MP</option>)}</select></label>
          <label>声音来源<select aria-label="声音来源" value={audioMode} onChange={e=>setAudioMode(e.target.value as JzlAudioMode)}>{(jzlNeedsAudio(skillId)?['参考音频']:['使用原声','参考音频','模型生成']).map(x=><option key={x}>{x}</option>)}</select></label>
          {audioMode==='参考音频'&&<select aria-label="参考音频" value={audioId} onChange={e=>setAudio(e.target.value)}><option value="">选择项目音频</option>{audios.map(a=><option value={a.id} key={a.id}>{a.name}</option>)}</select>}
          <small>{audioMode==='使用原声'?'原声在落盘时复用，不将 Audio 标签写入提示词。':audioMode==='参考音频'?'Audio 1 为音色/表演参考，无法保证逐字复刻。':'由 H3 生成音轨，不发送独立参考音频。'}{audioMode!=='使用原声'&&' 需要音频 VAE，缺失时插件会回退，源音轨关闭时可能静音。'}</small>
        </section>
      </aside>
      <main>
        <section><h3>03 · 选择编辑技能 <small>24 种</small></h3>
          {['主体','场景','表演','风格','综合','音频'].map(category=><div key={category} className="jzl-skill-group"><small>{category}</small><div>{JZL_SKILLS.filter(s=>s[2]===category).map(s=><button key={s[0]} className={'btn small '+(skillId===s[0]?'primary':'')} aria-pressed={skillId===s[0]} onClick={()=>{setSkill(s[0]);if(jzlNeedsAudio(s[0]))setAudioMode('参考音频');}}>{s[1]}</button>)}</div></div>)}
          <p>莲华摘要 · {skill.rule}</p>
          <small>原始 Skill 文件：{skill.file} · {skill.minImages?'至少 '+skill.minImages+' 张图':'可无图'}{jzlNeedsAudio(skillId)&&' · 需参考音频'}</small>
        </section>
        <section><h3>04 · 编辑说明</h3>
          <label>视频文本<textarea aria-label="视频文本" value={source} onChange={e=>setSource(e.target.value)} placeholder="明确源片对象、动作、位置及需要改动的内容；不要复述不需要修改的画面。"/></label>
          <label>图片文本 / 目标要求<textarea value={target} onChange={e=>setTarget(e.target.value)} placeholder="Picture 1 对应谁 / 什么；需要保留和修改什么。未提供的信息由参考素材决定。"/></label>
          <div className="rm-row"><button className={'btn '+(!builtin?'primary':'')} onClick={()=>setBuiltin(false)}>莲华预审模式</button><button className={'btn '+(builtin?'primary':'')} onClick={()=>setBuiltin(true)}>JZL 原始 Skill 模式</button></div>
          <small>{builtin?'由服务器本地 LLM 使用原版完整 Skill。此模式不能在莲华预审最终稿，插件读取或生成失败时可能直接使用输入的描述继续生成。':'使用莲华现有文本 API 生成候选稿；默认从 JZL 服务器读取原版完整 Skill，失败不会静默使用摘要。'}</small>
        </section>
        {!builtin&&<section><h3>05 · 流式提示词与审阅</h3>
          <label>规则来源<select aria-label="规则来源" value={skillSource} onChange={e=>setSkillSource(e.target.value as typeof skillSource)}><option value="original">服务器原版完整 Skill（推荐）</option><option value="summary">莲华内置规则摘要</option><option value="custom">导入自定义 Skill</option></select></label>
          {skillSource==='custom'&&<label>自定义 Skill (.md / .txt)<input type="file" accept=".md,.txt,text/plain,text/markdown" onChange={e=>{const file=e.target.files?.[0];e.target.value='';if(!file)return;skillFile.current=file;setCustomSkill('');setApproved('');if(file.size>128000){setError('Skill 文件不能超过128KB');return;}void file.arrayBuffer().then(bytes=>{
            if(skillFile.current!==file)return;
            const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
            if(!text.trim()){setError('Skill 文件为空');return;}
            setCustomSkill(text);setError('');
          }).catch(()=>{if(skillFile.current===file)setError('无法读取 Skill 文件，请使用 UTF-8 编码');});}}/>{customSkill&&<small>已读取 {customSkill.length} 字符</small>}</label>}
          <small>仅将规则、素材名称和用户描述发送给配置的文本模型，不上传原视频或图片。</small>
          <button className="btn" disabled={!source.trim()||pictureIds.length<skill.minImages} onClick={()=>void generate()}>生成候选提示词</button>
          {usedSkill&&<small>{usedSkill}</small>}
          <textarea className="jzl-prompt" aria-label="H3 最终提示词" value={prompt} onChange={e=>{setPrompt(e.target.value);setCandidateKey(settingsKey);setApproved('');}} placeholder="可以流式生成，也可以粘贴或手工修正完整 H3 六段式。"/>
          {prompt&&<small>{candidateKey!==settingsKey?'编辑条件已改变，请重新生成或人工修订后确认。':issues.length?issues.join('；'):'六段式格式、素材编号检查通过；内容仍需人工审阅。'}</small>}
          <button className="btn" disabled={!!issues.length||candidateKey!==settingsKey} onClick={()=>setApproved(key)}>{approved===key?'已确认当前稿':'确认当前稿'}</button>
        </section>}
        <section><h3>06 · 交付任务</h3>{sourceIssues.length>0&&<small>{sourceIssues.join('；')}</small>}
          <button className="btn primary" disabled={!!sourceIssues.length||(!builtin&&(approved!==key||!!issues.length))} onClick={deliver}>送入视频导演台 · 确认生成</button>
          <small>使用现有 ComfyUI 上传、进度与下载任务。联合窗口由 JZL 后端负责，不在莲华重写采样器。不支持遮罩级锁定或单窗口重拍。</small>
        </section>
      </main>
    </fieldset>
    {busy&&<section role="status"><div className="rm-row">{phase||'正在生成候选稿'}…<button className="btn small" onClick={()=>ctrl.current?.abort()}>取消</button></div><pre className="jzl-stream">{prompt}</pre></section>}
    {error&&<p role="alert">{error}</p>}
  </div>;
}
