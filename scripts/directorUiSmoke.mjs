// Standalone Chromium, synthetic project and queue. Does not start Tela or open user data.
import {chromium} from 'playwright';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import './src/styles.css';
 import './src/appThemes.css';
 import './src/studio.css';
 import TelaPanel from './src/components/TelaPanel';
 const project={id:'test',name:'纸船',assets:[{id:'a',name:'湖面',mediaType:'image'}],scenes:[],sequencePlans:[],storyboards:[{
   id:'b',sourceStoryTitle:'清晨的湖面',durationSec:15,shots:['纸船进入画面','小船经过树叶','轻轻靠岸'].map((prompt,i)=>({prompt,id:String(i),startSec:i*5,endSec:i*5+5}))
 }]};
 const messages=[];
 window.lianhuaDesktop={request:async req=>{
   window.textRequest=JSON.parse(req.body);
   if(window.badReview)return {status:200,body:JSON.stringify({choices:[{message:{content:'{}'},finish_reason:'stop'}]})};
   const content=JSON.stringify({pictures:[{picture:1,use:'retain the original waves'}]});
   return {status:200,body:JSON.stringify({choices:[{message:{content},finish_reason:'stop'}]})};
 },directorAgent:{
   history:async()=>({messages:messages.slice(),threadId:messages.length?'thread':undefined}),
   subscribe:cb=>{window.emitAgent=cb;return ()=>{window.emitAgent=undefined}},
   turn:async req=>{
     window.agentRequest=req;
     window.emitAgent({...req,kind:'tool',text:'preview_windows'});
     const text=req.mode==='workspace'?JSON.stringify({pictures:[{picture:1,use:'retain the water texture'}]}):req.mode==='chat'?'建议检查接缝。':JSON.stringify({action:'compile_h3',shots:[1,2,3].map(id=>({id,text:'Action '+id,carry:'steady'}))});
     messages.push({user:req.prompt.slice(0,30),answer:text,tools:1});
     return {text};
   },
   reset:async()=>{messages.length=0;},
 },tela:{
   jobs:async()=>window.finished?[window.finished]:[],status:async()=>({}),dryRun:async p=>{window.pending=p;return {id:'approval',token:'pass',engine:{version:'fixture'},args:[],models:[],refs:[],windows:4,seed:42,frames:p.frames||124,expected:{frames:360,size:'384x256'},prompt:p.prompt||p.retake.prompt}},
   review:async p=>p,
   submit:async approval=>{if(approval.token!=='pass')throw Error('invalid approval');const p=window.pending;window.payload=p;
     if(!p.retake)window.finished={id:'abcde1234',project:'test',state:'完成',started:1,form:p.form,file:{relativePath:'sample.mp4'},log:''};return 'demo'},
   skills:async r=>r.action==='list'?[{name:'H3 演示',id:'test',docs:['基础示例']}]:{text:'sample reference, private',version:'test',source:'demo'},
   presets:async()=>[{name:'组合',data:{entries:[{name:'柔光',content:'warm light',enabled:false}]}}],
   info:async()=>({models:['ref2va'],encoders:['encoder'],inventory:{rows:[]}})
 }};
 createRoot(document.getElementById('root')).render(<TelaPanel project={project} config={{enabled:true,model:'test',provider:'openai_compatible',baseUrl:'https://example.invalid/v1',apiKey:'dummy',maxTokens:2000,temperature:.4}}/>);
`},bundle:true,jsx:'automatic',write:false,outdir:'tmp',loader:{'.woff2':'empty','.png':'empty','.svg':'empty'},logLevel:'silent'});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(5000);
 page.on('pageerror',e=>console.error(e.message));
 await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
 await page.goto('http://localhost/');
 for(const file of outputFiles){
   if(file.path.endsWith('.css'))await page.addStyleTag({content:file.text});
   if(file.path.endsWith('.js'))await page.addScriptTag({content:file.text});
 }
 const click=name=>page.getByText(name,{exact:true}).click();
 await click('分镜合成长视频');
 await click('追加分镜稿');
 await page.getByText('从提示词组合选取',{exact:false}).click();
 await click('读取改写器预设');
 await page.getByRole('checkbox',{name:'柔光'}).check();
 await click('加入本机画面词');
 await page.locator('.ld-chat > summary').click();
 assert.equal(await page.getByLabel('分镜助手服务').inputValue(),'text');
 await page.getByLabel('分镜助手服务').selectOption('codex');
 await page.getByLabel('Codex 导演指令').fill('请检查分窗');
 await click('提问');
 await page.getByText('建议检查接缝。',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.agentRequest.prompt),'请检查分窗');
 await click('用 Codex 改写');
 await page.getByText('待确认',{exact:false}).waitFor();
 assert.equal(await page.evaluate(()=>window.agentRequest.prompt.includes('warm light')),false);
 assert.equal(await page.evaluate(()=>window.payload),undefined);
 assert.ok((await page.locator('.ld-preview > details pre').first().textContent()).includes('Action 1'));
 await page.locator('.ld-chat > summary').click();
 await click('本地组装');
 await page.getByText('待确认',{exact:false}).waitFor();
 assert.equal(await page.locator('.ld-preview > details:not(.ld-chat)').count(),4);
 if(process.argv[2])await page.screenshot({path:process.argv[2]});
 const windowTwo=page.locator('.ld-preview > details:not(.ld-chat)').nth(1);
 await windowTwo.locator('summary').click();
 await windowTwo.getByRole('textbox',{name:/此窗接续状态/}).fill('The bow passes the leaf.');
 assert.match(await windowTwo.locator('pre').innerText(),/The bow passes the leaf/);
 await click('采用建议窗宽');
 assert.doesNotMatch(await windowTwo.locator('pre').textContent(),/The bow passes the leaf/);
 await page.getByText('恢复原窗宽 · 141 帧').waitFor();
 await click('确认写入 Tela');
 assert.equal(await page.evaluate(()=>window.payload),undefined);
 await page.getByRole('button',{name:/生成视频.*预检/}).click();
 await page.getByRole('dialog',{name:'执行确认'}).waitFor();
 assert.equal(await page.evaluate(()=>window.payload),undefined);
 await click('返回');
 assert.equal(await page.evaluate(()=>window.payload),undefined);
 await page.getByRole('button',{name:/生成视频.*预检/}).click();
 await click('确认加入队列');
 const result=await page.evaluate(()=>window.payload);
 assert.equal(result.form.window,124);
 assert.equal(result.frames,362);
 assert.equal(result.form.seconds,15);
 assert.equal(result.prompt.split('warm light').length,5);
 await click('分镜合成长视频');
 assert.equal(await page.locator('.ld fieldset article').count(),3);
 assert.equal(await page.locator('.ld-preview > details:not(.ld-chat)').count(),4);
 await page.getByRole('button',{name:'关闭导演'}).click();
 await click('人工验收 · 待审片');
 await page.getByLabel('审片意见').fill('frame 120');
 await click('标记需返工');
 await page.getByText('人工验收 · 需返工').waitFor();
 await click('审片与局部重做');
 await page.getByRole('button',{name:/镜 2 · 5.00s/}).click();
 await page.getByPlaceholder('实际站位、左右手、动作偏差…').fill('observation-test');
 await page.getByPlaceholder('描述从第一帧到最后一帧的动作与运镜').fill('Slow drift');
 await click('预检局部新版本');
 await click('确认加入队列');
 const patch=await page.evaluate(()=>window.payload.retake);
 assert.deepEqual([patch.start,patch.end],[120,240]);
 assert.ok(patch.prompt.includes('warm light')&&!patch.prompt.includes('observation-test'));
 await click('分镜合成长视频');
 await click('导入 FeiHou 分镜 · 保存计划');
 await page.locator('input[accept*=".md"]').setInputFiles({name:'demo.md',mimeType:'text/markdown',buffer:Buffer.from('===== FEIHOU_SHOT 01 =====\n@range 0-4\n@pictures 1\n@demo keep\ndetailed_description:\n<Picture 1> water.')});
 await page.getByLabel('原图卡 1').selectOption('a');
 await click('确认追加到草稿');
 await click('启用超级导演运镜与调度');
 await click('本机技能资料 · 选段引用');
 await click('H3 演示');
 await click('基础示例');
 const source=page.getByLabel('技能原文');
 await source.focus();
 await source.press('Control+a');
 await source.press('Control+Shift+ArrowLeft');
 await page.getByRole('button',{name:/加入选中的 .* 字/}).click();
 assert.equal((await page.getByPlaceholder('只在点击 AI 改写后发送').inputValue()).trim(),'sample reference,');
 await click('本地组装');
 await page.getByText('待确认',{exact:false}).waitFor();
 assert.equal(await page.locator('.ld fieldset article').count(),4);
 await click('确认写入 Tela');
 await page.getByRole('button',{name:/生成视频.*预检/}).click();
 await click('确认加入队列');
 const mapped=await page.evaluate(()=>window.payload);
 assert.deepEqual(mapped.form.images,['a']);
 assert.ok(!mapped.prompt.includes('sample reference'));
 assert.ok(mapped.prompt.includes('subject_definitions:')&&mapped.prompt.includes('<Picture 1> water.')&&!mapped.prompt.includes('@demo'));
 await page.locator('[data-tela-review] > summary').click();
 assert.equal(await page.getByLabel('参考校对方式').inputValue(),'text');
 await page.evaluate(()=>{window.badReview=true;window.agentRequest=null;});
 await click('文本 API 校对用途');
 await page.getByText(/返回内容超出参考用途范围/).waitFor();
 assert.equal(await page.evaluate(()=>window.agentRequest),null);
 assert.equal(await page.getByLabel('Tela 提示词').inputValue(),mapped.form.prompt);
 await page.evaluate(()=>{window.badReview=false;});
 await click('文本 API 校对用途');
 await page.getByText('已生成用途建议，请检查后确认。').waitFor();
 const textRequest=await page.evaluate(()=>window.textRequest);
 assert.equal(textRequest.response_format.type,'json_object');
 assert.doesNotMatch(JSON.stringify(textRequest.messages),/warm light|sample reference|data:image/);
 assert.equal(await page.getByLabel('Tela 提示词').inputValue(),mapped.form.prompt);
 await page.getByLabel('参考校对方式').selectOption('codex');
 await click('Codex 校对用途');
 await page.getByText('已生成用途建议，请检查后确认。').waitFor();
 const agent=await page.evaluate(()=>window.agentRequest);
 assert.equal(agent.mode,'workspace');assert.ok(agent.skill);
 assert.doesNotMatch(agent.prompt,/warm light|sample reference|water\./);
 assert.equal(await page.getByLabel('Tela 提示词').inputValue(),mapped.form.prompt);
 await click('确认写入参考说明');
 await page.getByLabel('重叠帧数').selectOption('22');
 await page.getByRole('button',{name:/生成视频.*预检/}).click();
 const checked=await page.evaluate(()=>window.pending);
 assert.equal(checked.form.overlap,22);
 assert.ok(checked.prompt.split('||').every(t=>t.includes('retain the water texture')));
 assert.equal(await page.evaluate(()=>window.payload.form.prompt),mapped.form.prompt);
 console.log('Verified 3 shots / 4 windows / local additions / explicit queue handoff / draft recovery.');
}finally{await browser.close();}
