import {chromium} from 'playwright';
import {build} from 'esbuild';
import assert from 'node:assert/strict';
const {outputFiles}=await build({stdin:{resolveDir:process.cwd(),loader:'tsx',contents:`
 import React from 'react';
 import {createRoot} from 'react-dom/client';
 import './src/styles.css';
 import './src/appThemes.css';
 import './src/studio.css';
 import DirectorWorkspace from './src/components/DirectorWorkspace';
 const project={id:'p',name:'合成测试',sourceDocuments:[],characters:[{id:'a',name:'甲'}],generationTasks:[],storyboards:[{id:'b',shots:[]}]};
 window.writes=[];
 window.lianhuaDesktop={request:async r=>{
   window.textRequest=JSON.parse(r.body);
   return {status:200,body:JSON.stringify({choices:[{message:{content:'文本分析完成'},finish_reason:'stop'}]})};
 },directorAgent:{history:async()=>({messages:[]}),subscribe:()=>()=>{},
   turn:async r=>{window.last=r;return {text:r.prompt.startsWith('草案')?'{"text":"新稿"}':'分析完成'};}},tela:{jobs:async()=>[]}};
 createRoot(document.getElementById('root')).render(<DirectorWorkspace config={{enabled:true,model:'test',provider:'openai_compatible',baseUrl:'https://example.invalid/v1',apiKey:'dummy',maxTokens:2000,temperature:.4}} project={project} view="story" story="测试正文" requirement="保留" board="b"
   current={()=>({project,story:window.changed?'其他编辑':'测试正文'})} onStory={v=>window.writes.push(v)} onAppend={v=>window.writes.push(v)}/>);
`},bundle:true,jsx:'automatic',write:false,outdir:'tmp',loader:{'.woff2':'empty','.png':'empty','.svg':'empty'},logLevel:'silent'});
const browser=await chromium.launch({headless:true});
try{
 const page=await browser.newPage({viewport:{width:1280,height:800}});
 page.setDefaultTimeout(4000);
 await page.route('**/*',route=>route.fulfill({contentType:'text/html',body:'<div id="root"></div>'}));
 await page.goto('http://localhost/');
 for(const f of outputFiles)if(f.path.endsWith('.css'))await page.addStyleTag({content:f.text});else await page.addScriptTag({content:f.text});
 const button=name=>page.getByRole('button',{name,exact:true});
 const click=name=>button(name).click();
 const writes=()=>page.evaluate(()=>window.writes);
 await click('导演工作区');
 assert.equal(await page.getByLabel('助手服务').inputValue(),'text');
 await click('只读分析');
 await page.getByText('文本分析完成',{exact:true}).waitFor();
 assert.doesNotMatch(await page.evaluate(()=>JSON.stringify(window.textRequest)),/测试正文/);
 await page.getByLabel('助手服务').selectOption('codex');
 await click('只读分析');
 await page.getByText('分析完成',{exact:true}).waitFor();
 assert.equal(await page.evaluate(()=>window.last.mode),'workspace');
 assert.doesNotMatch(await page.evaluate(()=>window.last.prompt),/测试正文/);
 await page.getByText('剧情 · 当前编辑稿').click();
 await click('拟定剧情修改');
 await page.evaluate(()=>window.changed=true);
 await click('确认替换编辑稿');
 await page.getByText(/项目、章节或内容已变化/).waitFor();
 await click('丢弃草案');
 assert.deepEqual(await writes(),[]);
 await page.evaluate(()=>window.changed=false);
 await click('拟定剧情修改');await click('确认替换编辑稿');
 await click('角色资产');await page.getByText('角色资产 · 单人资料').click();
 await click('拟定追加要求');await click('确认追加要求');
 assert.deepEqual(await writes(),['新稿','保留\n新稿']);
 for(const name of ['生成','审片']){
   await click(name);
   assert.equal(await page.getByRole('button',{name:/拟定/}).count(),0);
 }
 await click('关闭工作区');
 console.log('Verified workspace opt-in, stale refusal, discard, explicit adoption and read-only stages.');
}finally{await browser.close();}
