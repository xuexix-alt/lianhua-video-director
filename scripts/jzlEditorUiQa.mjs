import { syntheticAudioFixture } from './videoAudioReferencesUiQa.mjs';
import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { createServer } from 'vite';

const server = await createServer({server:{host:'127.0.0.1',port:0,hmr:false,watch:null}});
let browser;
try {
  await server.listen();
  const origin = new URL(server.resolvedUrls.local[0]).origin;
  browser = await chromium.launch({headless:true});
  const page = await browser.newPage({viewport:{width:390,height:820}});
  page.setDefaultTimeout(8000);
  const failures = [], requests = [];
  page.on('pageerror', e=>failures.push(e.message));
  let sourceOk=false, holdSkill=false, releaseSkill;
  const marker='EXTERNAL_SKILL_SAMPLE';
  const candidate=['[SHOT_START]','===H3_PROMPT===','subject_definitions:','<Subject 1> from <Picture 1>.','summary:','Edit <Video 1>.','retention_analysis:','Keep its motion.','detailed_description:','[Shot 1] The performer remains seated.','overall_soundscape:','Room tone.','non_diegetic_music:','N/A','[SHOT_END]'].join('\n');
  await page.route('**/*', async route=>{
    const req=route.request(), url=new URL(req.url());
    if(url.origin!==origin) {failures.push('external request');return route.abort();}
    if(url.pathname==='/qa-jzl') return route.fulfill({contentType:'text/html',body:'<body style="margin:0"><div id="root"></div></body>'});
    if(url.pathname==='/jzl/swap_skill_text' && holdSkill){
      await new Promise(resolve=>{releaseSkill=resolve;});
      return route.abort().catch(()=>{});
    }
    if(url.pathname==='/jzl/swap_skill_text') return route.fulfill({status:sourceOk?200:400,json:{ok:sourceOk,name:url.searchParams.get('name'),text:marker}});
    if(req.method()==='POST'){
      requests.push(req.postDataJSON());
      const event = text=>'data: '+JSON.stringify({choices:[{delta:{content:text}}]})+'\n\n';
      return route.fulfill({contentType:'text/event-stream',body:event(candidate.slice(0,40))+event(candidate.slice(40))+'data: [DONE]\n\n'});
    }
    return route.continue();
  });
  await page.goto(origin+'/qa-jzl');
  await page.evaluate(async()=>{
    const React=(await import('/node_modules/.vite/deps/react.js')).default;
    const {createRoot}=(await import('/node_modules/.vite/deps/react-dom_client.js')).default;
    const {default:Remix}=await import('/src/components/VideoRemix.tsx');
    const {createInitialState}=await import('/src/storage.ts');
    const {jzlWorkflowTemplate}=await import('/src/jzlWorkflowTemplate.ts');
    const {importVideoWorkflowPreset}=await import('/src/videoWorkflowLibrary.ts');
    const {project,settings}=createInitialState();
    const workflow=importVideoWorkflowPreset(jzlWorkflowTemplate(),'qa',[]);
    settings.comfyuiVideo={enabled:true,baseUrl:location.origin,workflows:[workflow],activeWorkflowId:workflow.id};
    settings.textApi={...settings.textApi,enabled:true,provider:'openai',model:'qa',apiKey:'',baseUrl:location.origin+'/v1'};
    project.assets=['video','image','image','audio'].map((type,i)=>({type,mediaType:type,id:String(i),name:'asset'+i+'a'.repeat(80),fileName:i===3?'sample.wav':'sample',durationSec:5,tags:[]}));
    window.sent=[];
    window.fixture={project,settings};
    createRoot(document.querySelector('#root')).render(React.createElement(Remix,{settings,project,navigate:()=>{},update:()=>{},send:d=>window.sent.push(d)}));
  });
  const button=name=>page.getByRole('button',{name,exact:true});
  const label=name=>page.getByLabel(name,{exact:true});
  await button('H3 全能编辑').click();
  await button('返回参考片改编').click();
  await button('H3 全能编辑').click();
  await button('多人替换').click();
  const generate=button('生成候选提示词');
  await label('视频文本').fill('test');
  await label('追加参考图').selectOption('1');
  assert.ok(await generate.isDisabled());
  await label('追加参考图').selectOption('2');
  await button('前移').last().click();
  assert.match(await page.locator('.jzl-pictures small').first().innerText(),/Picture 1 · asset2/);
  await button('移除').last().click();
  await button('口播修改').click();
  await label('参考音频').selectOption('3');
  await button('单人替换').click();
  await label('声音来源').selectOption('模型生成');
  await label('声音来源').selectOption('使用原声');
  await generate.click();
  await page.getByRole('alert').filter({hasText:'HTTP 400'}).waitFor();
  assert.equal(requests.length,0);
  holdSkill=true;
  const pending=page.waitForRequest(req=>req.url().includes('swap_skill_text'));
  await generate.click();
  await pending;
  await button('取消').click();
  await page.waitForSelector('.jzl-editor fieldset:enabled');
  releaseSkill();
  holdSkill=false;
  assert.equal(requests.length,0);
  sourceOk=true;
  await generate.click();
  await page.waitForFunction(()=>document.querySelector('.jzl-prompt').value.includes('[SHOT_END]'));
  assert.ok(requests[0].messages.some(m=>m.role==='user'&&m.content.includes(marker)));
  assert.ok(!requests[0].messages.some(m=>m.role==='system'&&m.content.includes(marker)));
  await button('确认当前稿').click();
  const deliver=button('送入视频导演台 · 确认生成');
  assert.ok(await deliver.isEnabled());
  await label('H3 最终提示词').fill(candidate+' ');
  assert.ok(await deliver.isDisabled());
  await button('确认当前稿').click();
  await label('视频文本').fill('changed');
  await label('视频文本').fill('test');
  assert.ok(await deliver.isDisabled());
  await label('规则来源').selectOption('custom');
  await page.locator('input[type=file]').setInputFiles({name:'custom.md',mimeType:'text/markdown',buffer:Buffer.from('CUSTOM_RULE')});
  await page.getByText(/已读取 11 字符/).waitFor();
  await generate.click();
  await button('确认当前稿').click();
  assert.ok(requests[1].messages.some(m=>m.role==='user'&&m.content.includes('CUSTOM_RULE')));
  await label('规则来源').selectOption('summary');
  await generate.click();
  await button('确认当前稿').click();
  assert.equal(requests.length,3);
  assert.ok(!JSON.stringify(requests[2]).includes('CUSTOM_RULE'));
  assert.ok(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
  await deliver.click();
  const [draft]=await page.evaluate(()=>window.sent);
  assert.equal(draft.prompt,candidate);
  assert.equal(draft.references[0].assetId,'2');
  assert.equal(draft.videoReferences[0].assetId,'0');
  await button('JZL 原始 Skill 模式').click();
  await deliver.click();
  assert.equal(requests.length,3);
  assert.equal(await page.evaluate(()=>JSON.parse(window.sent[1].parameters.manager_settings).prompt_cfg.source),'内置skill');
  await button('口播修改').click();
  await deliver.click();
  // Exercise the real engine with synthetic bytes and local transport doubles.
  const submission=await page.evaluate(async audio=>{
    const {VideoGenerationEngine}=await import('/src/videoGeneration.ts');
    const {createInitialState}=await import('/src/storage.ts');
    const {project,settings}=window.fixture;
    const data=['video/mp4','image/png','image/png','audio/wav'];
    project.assets.forEach((asset,i)=>{
      asset.mimeType=data[i]; asset.fileName='test.'+data[i].split('/')[1];
      asset.dataUrl='data:'+data[i]+';base64,QUJD';
    });
    project.assets[3]=audio;
    let state={...createInitialState(),project,settings,projects:[project],activeProjectId:project.id};
    const graphs=[], downloads=[], uploads=[], saved=new Map();
    const response=data=>({status:200,body:JSON.stringify(data)});
    const desktop={
      videoRequest:async req=>{
        const path=new URL(req.url).pathname;
        if(path==='/upload/image'){
          const name=req.multipart.files[0].fileName;
          uploads.push(name);
          return response({name,subfolder:'uploaded'});
        }
        if(path==='/prompt'){
          graphs.push(JSON.parse(req.body).prompt);
          return response({prompt_id:'job'});
        }
        if(path.startsWith('/history'))return response({job:{status:{completed:true,status_str:'success'},
          outputs:{10:{images:[{filename:'edit_1次生成分段1_00001.mp4'},{filename:'result_merged_00001_.mp4'}]}}}});
        if(path==='/queue')return response({queue_running:[],queue_pending:[]});
        throw Error('Unexpected path '+path);
      },
      saveVideoTaskCheckpoint:async task=>{saved.set(task.id,structuredClone(task));return {persisted:true};},
      getVideoTaskCheckpoint:async id=>saved.get(id),
      deleteVideoTaskCheckpoint:async id=>saved.delete(id),
      setVideoTaskCredential:async()=>({persisted:true}),getVideoTaskCredential:async()=>null,
      onVideoProgress:()=>()=>{},watchVideoProgress:async()=>{},unwatchVideoProgress:async()=>{},
      downloadGeneratedMedia:async req=>{
        downloads.push(req.url);
        return {fileName:'result.mp4',relativePath:'video/result.mp4',checksum:'test',sizeBytes:20,
          mediaType:'video',managed:true,missing:false,url:'lianhua-media://asset/result.mp4'};
      },
    };
    const engine=new VideoGenerationEngine({getState:()=>state,setState:f=>{state=f(state);},
      persistState:async()=>{},onRuntime:()=>{},desktop,pollIntervalMs:25});
    try{
      const id=await engine.start(window.sent[2]);
      const job=()=>state.project.generationTasks.find(t=>t.id===id);
      for(let i=0;i<150 && !job()?.resultAssetId && job()?.status!=='failed';i++)
        await new Promise(resolve=>setTimeout(resolve,25));
      if(!job()?.resultAssetId)throw Error(JSON.stringify([job()?.status,job()?.error,job()?.videoJob?.message,uploads.length,graphs.length]));
      return {uploads,downloads,graphs};
    }finally{engine.dispose();}
  },syntheticAudioFixture('3','test'));
  assert.equal(submission.graphs.length,1);
  assert.equal(submission.uploads.length,3);
  const bus=JSON.parse(submission.graphs[0][8].inputs.media_settings);
  for(const [kind,ext] of [['images','png'],['videos','mp4'],['audios','wav']]){
    assert.equal(bus[kind][0].path,'uploaded/'+submission.uploads.find(name=>name.endsWith('.'+ext)));
  }
  assert.equal(bus.videos[0].audio_enabled,false);
  assert.equal(submission.downloads.length,1);
  assert.match(submission.downloads[0],/result_merged_00001_/);
  assert.deepEqual(failures,[]);
  console.log('JZL UI passed: entry, ordering, audio, 3 rule sources, stream, approval, cancel, native handoff, 390px, engine upload, queue, history and merged download.');
} finally {
  await browser?.close();
  await server.close();
}
